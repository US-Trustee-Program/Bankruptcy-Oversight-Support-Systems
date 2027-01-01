import { createAuditRecord, TOD_FAX_LOAD_USER_REFERENCE } from '@common/cams/auditable';
import {
  getFaxPhone,
  normalizePublicPhones,
  PublicContactInformation,
  sortPublicPhones,
} from '@common/cams/contact';
import { Trustee, TrusteeHistory, TrusteePublicContactHistory } from '@common/cams/trustees';
import { ApplicationContext } from '../../adapters/types/basic';
import { AtsTrusteeRecord } from '../../adapters/types/ats.types';
import { formatTodFax } from '../../adapters/gateways/ats/cleansing/ats-mappings';
import { UnknownError } from '../../common-errors/unknown-error';
import factory from '../../factory';
import { findClosestTodRecords } from '../trustee-data-report/compare-trustee-profiles';
import { csvCell } from './csv-cell';
import { BASE_DELAY_MS, retryOnRateLimit } from './dataflow-backoff';
import { DEFAULT_INVOCATION_BUDGET_MS } from './invocation-budget';
import { getMigrationFilesContainerName } from './migration-files-container';
import { MaybeData } from './queue-types';

const MODULE_NAME = 'LOAD-TOD-FAX-NUMBERS-USE-CASE';

const TRUSTEE_BATCH_SIZE = 100;

const REVIEW_REASONS = {
  tied: 'The closest TOD records have different fax numbers.',
  closestHasNone:
    'The closest TOD record has no usable fax number, but another linked record has one.',
  removed: 'The fax number loaded from TOD was later removed in CAMS.',
};

type FaxChoice =
  | { kind: 'fax'; fax: string }
  | { kind: 'review'; reason: string }
  | { kind: 'unusable' | 'noTodFax' | 'todRecordMissing' };

type FaxLoadResult = { trusteeId: string } & (
  | {
      outcome:
        | 'loaded'
        // The number was stored by an earlier attempt that could not write the history entry.
        | 'historyAdded'
        | 'loadedEarlier'
        | 'alreadyHadFax'
        | 'unusable'
        | 'noTodFax'
        | 'todRecordMissing'
        | 'notFromTod'
        | 'savedMeanwhile'
        | 'failed';
    }
  | { outcome: 'review'; trusteeName: string; reason: string; todFaxNumbers: string }
);

type FaxLoadCounts = Record<FaxLoadResult['outcome'], number>;

/**
 * What a continuation carries between invocations. Each pass re-reads every trustee, so numbers
 * loaded by an earlier pass of the same run show as loaded earlier; only how many has to be carried.
 */
export type FaxLoadState = { loaded: number; historyAdded: number };

export const INITIAL_FAX_LOAD_STATE: FaxLoadState = { loaded: 0, historyAdded: 0 };

export type FaxLoadPassOutcome =
  | { kind: 'complete'; results: FaxLoadResult[]; counts: FaxLoadCounts }
  | { kind: 'escape'; state: FaxLoadState; backoffSeconds: number };

type FaxLoadPassOptions = {
  startedAt?: number;
  safeThresholdMs?: number;
  baseDelayMs?: number;
};

/** Stops the pass so that a continuation can finish the run. */
class PassEscape extends Error {
  constructor(readonly backoffMs: number) {
    super('Invocation budget spent');
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const linkedTodIds = (trustee: Trustee) => trustee.legacy?.truIds ?? [];

/**
 * The fax number to load for a trustee, from the closest linked TOD records by the trustee data
 * report's rule. Records that match equally well but hold different numbers are left to a person.
 */
function chooseFax(trustee: Trustee, records: AtsTrusteeRecord[]): FaxChoice {
  if (records.length === 0) return { kind: 'todRecordMissing' };

  const usableFaxes = (from: AtsTrusteeRecord[]) => [
    ...new Set(from.map((record) => formatTodFax(record.FAX)).filter((fax) => !!fax)),
  ];
  const closest = usableFaxes(findClosestTodRecords(trustee, records).map(({ record }) => record));
  if (closest.length === 1) return { kind: 'fax', fax: closest[0]! };
  if (closest.length > 1) return { kind: 'review', reason: REVIEW_REASONS.tied };
  if (usableFaxes(records).length > 0) {
    return { kind: 'review', reason: REVIEW_REASONS.closestHasNone };
  }
  return { kind: records.some((record) => record.FAX?.trim()) ? 'unusable' : 'noTodFax' };
}

const isLoadEntry = (entry: TrusteeHistory) =>
  entry.updatedBy.id === TOD_FAX_LOAD_USER_REFERENCE.id;

/** The latest history entry that put this Fax number on the trustee, if any. */
function findEntryThatAdded(fax: string, history: TrusteePublicContactHistory[]) {
  return history
    .filter(
      ({ before, after }) =>
        getFaxPhone(after)?.number === fax && getFaxPhone(before)?.number !== fax,
    )
    .reduce<TrusteePublicContactHistory | undefined>(
      (latest, entry) => (!latest || entry.updatedOn > latest.updatedOn ? entry : latest),
      undefined,
    );
}

function withFax(contact: PublicContactInformation, fax: string): PublicContactInformation {
  const phones = normalizePublicPhones(contact);
  return { ...contact, phones: sortPublicPhones([...phones, { number: fax, type: 'fax' }]) };
}

function withoutFax(contact: PublicContactInformation): PublicContactInformation {
  return {
    ...contact,
    phones: normalizePublicPhones(contact).filter(({ type }) => type !== 'fax'),
  };
}

const describeTodFaxes = (records: AtsTrusteeRecord[]) =>
  [...records]
    .sort((a, b) => a.ID - b.ID)
    .map((record) => `TOD ID ${record.ID}: ${record.FAX?.trim() || 'none'}`)
    .join('; ');

/**
 * Trustees still stored with one untyped public phone, from before CAMS-997. Such a phone is read
 * as the Office number only while there are no typed phones, so adding a Fax would hide it.
 */
const isBeforePhoneMigration = ({ public: contact }: Trustee) =>
  !!(contact as { phone?: unknown }).phone && !contact.phones;

/**
 * One pass over every trustee, filling empty public Fax numbers from TOD. Rate limited (429) CAMS
 * reads and writes back off and retry in place. When the next backoff would not fit in the
 * invocation budget, the pass stops with `escape` and the state a continuation needs. A trustee
 * that fails is recorded and the pass moves on; a failed read stops the pass with an error.
 *
 * Writes go through the repository, not TrusteesUseCase, so the Office of Oversight is not emailed.
 */
async function runLoadPass(
  context: ApplicationContext,
  state: FaxLoadState,
  options: FaxLoadPassOptions = {},
): Promise<MaybeData<FaxLoadPassOutcome>> {
  const {
    startedAt = Date.now(),
    safeThresholdMs = DEFAULT_INVOCATION_BUDGET_MS,
    baseDelayMs = BASE_DELAY_MS,
  } = options;
  const { logger } = context;
  const results: FaxLoadResult[] = [];
  const countOf = (outcome: FaxLoadResult['outcome']) =>
    results.filter((result) => result.outcome === outcome).length;

  const withRetry = async <T>(description: string, operation: () => Promise<T>): Promise<T> => {
    const attempt = await retryOnRateLimit(operation, {
      startedAt,
      safeThresholdMs,
      baseDelayMs,
      onBackoff: (attemptNumber, backoffMs) =>
        logger.info(
          MODULE_NAME,
          `RU-throttled ${description} (attempt ${attemptNumber}) — backing off ${backoffMs}ms before retry.`,
        ),
    });
    if (attempt.kind === 'escape') throw new PassEscape(attempt.backoffMs);
    return attempt.value;
  };

  try {
    const repo = factory.getTrusteesRepository(context);
    const ats = factory.getAtsGateway(context);

    const addHistory = ({ trusteeId }: Trustee, before: unknown, after: unknown) =>
      withRetry(`writing history for trustee ${trusteeId}`, () =>
        repo.createTrusteeHistory(
          createAuditRecord<TrusteePublicContactHistory>(
            {
              documentType: 'AUDIT_PUBLIC_CONTACT',
              trusteeId,
              before: before as PublicContactInformation,
              after: after as PublicContactInformation,
            },
            TOD_FAX_LOAD_USER_REFERENCE,
          ),
        ),
      );

    const loadTrustee = async (
      trustee: Trustee,
      records: AtsTrusteeRecord[],
      history: TrusteePublicContactHistory[],
    ): Promise<FaxLoadResult> => {
      const { trusteeId } = trustee;
      const storedFax = getFaxPhone(trustee.public)?.number;
      const review = (reason: string): FaxLoadResult => ({
        trusteeId,
        outcome: 'review',
        trusteeName: trustee.name,
        reason,
        todFaxNumbers: describeTodFaxes(records),
      });

      if (storedFax) {
        const addedBy = findEntryThatAdded(storedFax, history);
        if (addedBy) {
          return { trusteeId, outcome: isLoadEntry(addedBy) ? 'loadedEarlier' : 'alreadyHadFax' };
        }
        const choice = chooseFax(trustee, records);
        if (choice.kind !== 'fax' || choice.fax !== storedFax) {
          return { trusteeId, outcome: 'alreadyHadFax' };
        }
        await addHistory(trustee, withoutFax(trustee.public), trustee.public);
        return { trusteeId, outcome: 'historyAdded' };
      }

      if (history.some(isLoadEntry)) return review(REVIEW_REASONS.removed);

      const choice = chooseFax(trustee, records);
      if (choice.kind === 'review') return review(choice.reason);
      if (choice.kind !== 'fax') return { trusteeId, outcome: choice.kind };

      const updated = withFax(trustee.public, choice.fax);
      const written = await withRetry(`writing trustee ${trusteeId}`, () =>
        repo.setPublicContactIfUnchanged(trusteeId, trustee.updatedOn, updated),
      );
      if (!written) return { trusteeId, outcome: 'savedMeanwhile' };
      await addHistory(trustee, trustee.public, updated);
      return { trusteeId, outcome: 'loaded' };
    };

    const trustees = await withRetry('reading trustees', () => repo.listTrustees());

    const beforeMigration = trustees.filter(isBeforePhoneMigration).length;
    if (beforeMigration > 0) {
      throw new Error(
        `${beforeMigration} trustee(s) still have a public phone with no type. Run the CAMS-997 public contact phone migration first.`,
      );
    }

    const linked = trustees.filter((trustee) => linkedTodIds(trustee).length > 0);
    trustees
      .filter((trustee) => linkedTodIds(trustee).length === 0)
      .forEach(({ trusteeId }) => results.push({ trusteeId, outcome: 'notFromTod' }));

    for (let start = 0; start < linked.length; start += TRUSTEE_BATCH_SIZE) {
      const batch = linked.slice(start, start + TRUSTEE_BATCH_SIZE);
      const history = (await withRetry('reading trustee history', () =>
        repo.listTrusteeHistoryForTrustees(
          batch.map(({ trusteeId }) => trusteeId),
          ['AUDIT_PUBLIC_CONTACT'],
        ),
      )) as TrusteePublicContactHistory[];
      const todIds = [...new Set(batch.flatMap(linkedTodIds))].map(Number).filter(Number.isInteger);
      const recordsById = new Map(
        (await ats.getTrusteesByIds(context, todIds)).map((record) => [String(record.ID), record]),
      );

      for (const trustee of batch) {
        const { trusteeId } = trustee;
        try {
          results.push(
            await loadTrustee(
              trustee,
              linkedTodIds(trustee).flatMap((id) => recordsById.get(id) ?? []),
              history.filter((entry) => entry.trusteeId === trusteeId),
            ),
          );
        } catch (originalError) {
          if (originalError instanceof PassEscape) throw originalError;
          // Only the message is logged: the adapter attaches the query and the contact information
          // to the errors it throws.
          logger.error(
            MODULE_NAME,
            `Failed to load the fax number for trustee ${trusteeId}: ${errorText(originalError)}`,
          );
          results.push({ trusteeId, outcome: 'failed' });
        }
      }
    }

    return { data: { kind: 'complete', results, counts: countResults(results, state) } };
  } catch (originalError) {
    const progress = {
      loaded: state.loaded + countOf('loaded'),
      historyAdded: state.historyAdded + countOf('historyAdded'),
    };
    if (originalError instanceof PassEscape) {
      const backoffSeconds = Math.ceil(originalError.backoffMs / 1000);
      return { data: { kind: 'escape', state: progress, backoffSeconds } };
    }
    return {
      error: new UnknownError(MODULE_NAME, {
        message: `${errorText(originalError)} Loaded before it stopped: ${progress.loaded}.`,
        originalError: originalError instanceof Error ? originalError : undefined,
      }),
    };
  }
}

/** Counts each outcome, moving what earlier passes of this run did out of the loaded-earlier count. */
function countResults(results: FaxLoadResult[], state: FaxLoadState): FaxLoadCounts {
  const counts: FaxLoadCounts = {
    loaded: 0,
    historyAdded: 0,
    loadedEarlier: 0,
    alreadyHadFax: 0,
    review: 0,
    unusable: 0,
    noTodFax: 0,
    todRecordMissing: 0,
    notFromTod: 0,
    savedMeanwhile: 0,
    failed: 0,
  };
  results.forEach(({ outcome }) => counts[outcome]++);
  for (const outcome of ['loaded', 'historyAdded'] as const) {
    const moved = Math.min(state[outcome], counts.loadedEarlier);
    counts[outcome] += moved;
    counts.loadedEarlier -= moved;
  }
  return counts;
}

const REVIEW_REPORT_BLOB_NAME = 'load-tod-fax-numbers-review.csv';
const REVIEW_REPORT_HEADERS = 'trusteeId,trusteeName,reason,todFaxNumbers';

/**
 * Writes the trustees a person has to review as a CSV in object storage. The file is overwritten
 * on every run, and holds only the header when there are none, so an earlier run's list cannot be
 * mistaken for this one. Returns the container-qualified blob name.
 */
async function writeReviewReport(
  context: ApplicationContext,
  results: FaxLoadResult[],
): Promise<string> {
  const containerName = getMigrationFilesContainerName();
  const rows = results.flatMap((result) =>
    result.outcome === 'review'
      ? [
          [result.trusteeId, result.trusteeName, result.reason, result.todFaxNumbers]
            .map(csvCell)
            .join(','),
        ]
      : [],
  );
  await factory
    .getObjectStorageGateway(context)
    .writeObject(
      containerName,
      REVIEW_REPORT_BLOB_NAME,
      [REVIEW_REPORT_HEADERS, ...rows].join('\n'),
    );
  return `${containerName}/${REVIEW_REPORT_BLOB_NAME}`;
}

const LoadTodFaxNumbers = {
  runLoadPass,
  writeReviewReport,
};

export default LoadTodFaxNumbers;
