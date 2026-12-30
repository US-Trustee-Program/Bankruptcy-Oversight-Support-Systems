import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { CamsError } from '../../common-errors/cams-error';
import { getCamsError } from '../../common-errors/error-utilities';
import {
  TrusteeDataDifference,
  TrusteeDataEmailRecords,
  TrusteeDataReportRun,
  TrusteeDataReportSummary,
} from '@common/cams/trustee-data-report';
import {
  AtsAppointmentRecord,
  AtsTrusteeRecord,
  TrusteeAppointmentsResult,
} from '../../adapters/types/ats.types';
import {
  compareTrusteeProfile,
  findDisagreeingTodRecords,
  findCamsOnly,
  findTodOnly,
  summarize,
} from './compare-trustee-profiles';
import TrusteeDataReportLock from './trustee-data-report-lock';
import { compareTrusteeAppointments } from './compare-trustee-appointments';
import { buildDistrictToDivisionsMap } from '../dataflows/trustee-load-rules';
import { Trustee, TrusteeHistory } from '@common/cams/trustees';
import { assignCauses } from './difference-causes';
import {
  assignEmailOutcomes,
  emailRecordLookups,
  emailRecordsFrom,
  PER_TRUSTEE_LOGGING_BEGAN,
} from './email-outcomes';

export const RUN_TRUSTEE_DATA_REPORT_MODULE_NAME = 'RUN-TRUSTEE-DATA-REPORT';
const MODULE_NAME = RUN_TRUSTEE_DATA_REPORT_MODULE_NAME;

/** TOD trustees read per page message. */
const PAGE_SIZE = 100;

// This use case only reads trustees, appointments and TOD. Its only writes are to the
// trustee-data-report collection and the run lock.

function addCounts<K extends string>(a: Record<K, number>, b: Record<K, number>) {
  const sum = { ...a };
  for (const [key, count] of Object.entries(b) as [K, number][]) {
    sum[key] += count;
  }
  return sum;
}

function addSummaries(
  a: TrusteeDataReportSummary,
  b: TrusteeDataReportSummary,
): TrusteeDataReportSummary {
  return {
    trusteesCompared: a.trusteesCompared + b.trusteesCompared,
    todOnly: a.todOnly + b.todOnly,
    todOnlyStatusMissing: a.todOnlyStatusMissing + b.todOnlyStatusMissing,
    camsOnly: a.camsOnly + b.camsOnly,
    fieldDifferences: a.fieldDifferences + b.fieldDifferences,
    fieldDifferencesByField: addCounts(a.fieldDifferencesByField, b.fieldDifferencesByField),
    appointmentsTodOnly: a.appointmentsTodOnly + b.appointmentsTodOnly,
    appointmentsCamsOnly: a.appointmentsCamsOnly + b.appointmentsCamsOnly,
    appointmentFieldDifferences: a.appointmentFieldDifferences + b.appointmentFieldDifferences,
    appointmentFieldDifferencesByField: addCounts(
      a.appointmentFieldDifferencesByField,
      b.appointmentFieldDifferencesByField,
    ),
    appointmentsDivisionsNarrowed:
      a.appointmentsDivisionsNarrowed + b.appointmentsDivisionsNarrowed,
    todAppointmentsNotTranslated: a.todAppointmentsNotTranslated + b.todAppointmentsNotTranslated,
    todRecordsDisagree: a.todRecordsDisagree + b.todRecordsDisagree,
    changedOrCreatedInCams: a.changedOrCreatedInCams + b.changedOrCreatedInCams,
    differedSinceLoad: a.differedSinceLoad + b.differedSinceLoad,
    emailOutcomes: addCounts(a.emailOutcomes, b.emailOutcomes),
  };
}

async function requireRun(
  context: ApplicationContext,
  runId: string,
): Promise<TrusteeDataReportRun> {
  const run = await factory.getTrusteeDataReportRepository(context).readRun(runId);
  if (!run) {
    throw new CamsError(MODULE_NAME, { message: `Trustee data report run ${runId} not found.` });
  }
  return run;
}

async function requireLock(context: ApplicationContext, runId: string): Promise<void> {
  if (!(await TrusteeDataReportLock.isCurrentRun(context, runId))) {
    throw new CamsError(MODULE_NAME, {
      message: `Trustee data report run ${runId} no longer holds the run lock.`,
    });
  }
}

/**
 * Records one page's differences and counts, replacing anything an earlier attempt at the same
 * page wrote, so a retried page is never counted twice. The run's summary is added up from these
 * page counts when the run finishes. The lock is checked again just before writing, so a run that
 * was replaced while it read this page writes nothing.
 */
async function recordPage(
  context: ApplicationContext,
  runId: string,
  pageKey: string,
  differences: TrusteeDataDifference[],
  trusteesCompared: number,
): Promise<void> {
  await requireLock(context, runId);
  await factory
    .getTrusteeDataReportRepository(context)
    .replacePageResults(runId, pageKey, differences, summarize(differences, trusteesCompared));
}

/** The kinds of trustee history that can explain a difference in a trustee both systems have. */
const COMPARED_TRUSTEE_HISTORY_TYPES: TrusteeHistory['documentType'][] = [
  'AUDIT_NAME',
  'AUDIT_PUBLIC_CONTACT',
  'AUDIT_INTERNAL_CONTACT',
  'AUDIT_APPOINTMENT',
];

/** Only the entry that created a trustee can explain a trustee only CAMS has. */
const CAMS_ONLY_HISTORY_TYPES: TrusteeHistory['documentType'][] = ['AUDIT_NAME'];

/** The most trustees whose history one query asks for, to bound each query's cost. */
const HISTORY_CHUNK_SIZE = 500;

/**
 * Adds each difference's cause from the history of the trustees they are about, read in queries of
 * at most HISTORY_CHUNK_SIZE trustees each.
 */
async function withCauses(
  context: ApplicationContext,
  differences: TrusteeDataDifference[],
  historyTypes: TrusteeHistory['documentType'][],
): Promise<TrusteeDataDifference[]> {
  const trusteeIds = [
    ...new Set(differences.flatMap(({ camsTrusteeId }) => (camsTrusteeId ? [camsTrusteeId] : []))),
  ];
  const repo = factory.getTrusteesRepository(context);
  const history: TrusteeHistory[] = [];
  for (let start = 0; start < trusteeIds.length; start += HISTORY_CHUNK_SIZE) {
    const chunk = trusteeIds.slice(start, start + HISTORY_CHUNK_SIZE);
    history.push(...(await repo.listTrusteeHistoryForTrustees(chunk, historyTypes)));
  }
  return assignCauses(differences, history);
}

/** The Log Analytics workspace the dataflows app logs to, shared with the bounce poll. */
const emailRecordsWorkspace = () => process.env.ANALYTICS_WORKSPACE_CUSTOMER_ID;

/**
 * How far back notification email records go. Never throws: a run without email records still
 * reports its differences and causes, so a missing setting or failed query only logs a warning.
 */
async function measureEmailRecords(
  context: ApplicationContext,
  runId: string,
): Promise<TrusteeDataEmailRecords> {
  const notAvailable = (reason: string): TrusteeDataEmailRecords => {
    context.logger.warn(MODULE_NAME, `Run ${runId}: email records not available: ${reason}`);
    return { available: false };
  };
  const workspaceId = emailRecordsWorkspace();
  if (!workspaceId) return notAvailable('ANALYTICS_WORKSPACE_CUSTOMER_ID is not configured.');
  try {
    const emailRecords = emailRecordsFrom(
      await factory
        .getTrusteeNotificationLogGateway(context)
        .findEarliestRecordTime(workspaceId, PER_TRUSTEE_LOGGING_BEGAN),
    );
    return emailRecords.available
      ? emailRecords
      : notAvailable('the workspace holds no app log records.');
  } catch (error) {
    return notAvailable((error as Error).message);
  }
}

/**
 * Adds each CAMS-caused row's notification email outcome, with one log query for the trustees
 * whose outcome depends on the records, and none when no row does. Never throws: if the records
 * cannot be read, those rows are left without an outcome and a warning is logged, as at run start.
 */
async function withEmailOutcomes(
  context: ApplicationContext,
  emailRecords: TrusteeDataEmailRecords | undefined,
  differences: TrusteeDataDifference[],
): Promise<TrusteeDataDifference[]> {
  const lookups = emailRecords?.available ? emailRecordLookups(differences, emailRecords) : [];
  if (lookups.length === 0) return assignEmailOutcomes(differences, emailRecords);

  const workspaceId = emailRecordsWorkspace();
  const notRead = (reason: string) => {
    context.logger.warn(
      MODULE_NAME,
      `Email outcomes left unset for ${lookups.length} row(s): ${reason}`,
    );
    return assignEmailOutcomes(differences, emailRecords);
  };
  if (!workspaceId) return notRead('ANALYTICS_WORKSPACE_CUSTOMER_ID is no longer configured.');

  const since = lookups.map(({ changedOn }) => changedOn).sort()[0];
  // Taken before the query, so a log line that lands during it is never treated as missing.
  const readOn = new Date().toISOString();
  try {
    const records = await factory
      .getTrusteeNotificationLogGateway(context)
      .findNotificationRecords(
        workspaceId,
        [...new Set(lookups.map(({ trusteeId }) => trusteeId))],
        since,
      );
    return assignEmailOutcomes(differences, emailRecords, { records, readOn });
  } catch (error) {
    return notRead((error as Error).message);
  }
}

const FINALIZE_PAGE_KEY = 'finalize';
const pageKeyFor = (cursor: number | null) => `page-${cursor ?? 'start'}`;

/**
 * Moves a queued run to running. Returns 'skipped' for a missing run or one already past
 * queued (a redelivered start message), and fails a run that does not hold the lock.
 *
 * Email records are measured before the run is read, so the run is checked and written with
 * nothing slow between them: a duplicate start cannot overwrite a run that finished meanwhile.
 */
async function startRun(
  context: ApplicationContext,
  runId: string,
): Promise<'started' | 'skipped'> {
  const emailRecords = await measureEmailRecords(context, runId);
  const reportRepo = factory.getTrusteeDataReportRepository(context);
  const run = await reportRepo.readRun(runId);
  if (!run || run.status !== 'queued') {
    context.logger.warn(
      MODULE_NAME,
      `Skipping start for run ${runId}: status ${run?.status ?? 'missing'}.`,
    );
    return 'skipped';
  }
  if (!(await TrusteeDataReportLock.isCurrentRun(context, runId))) {
    await failRun(context, runId, 'The run did not hold the run lock when it started.');
    return 'skipped';
  }
  await reportRepo.upsertRun({
    ...run,
    status: 'running',
    startedAt: new Date().toISOString(),
    emailRecords,
    comparesFax: !!context.featureFlags['trustee-public-office-fax'],
  });
  return 'started';
}

type ComparedTrustee = { trustee: Trustee; truIds: string[] };

function notTranslatedRow(
  trustee: Trustee,
  todId: string,
  atsAppointment: AtsAppointmentRecord,
  reason: string,
): TrusteeDataDifference {
  return {
    kind: 'tod-appointment-not-translated',
    camsTrusteeId: trustee.trusteeId,
    trusteeName: trustee.name,
    todIds: [todId],
    todAppointment: {
      district: atsAppointment.DISTRICT,
      state: atsAppointment.STATE,
      chapter: atsAppointment.CHAPTER,
      status: atsAppointment.STATUS,
    },
    reason,
  };
}

/**
 * One row per TOD appointment the load skipped or could not translate, for the first compared
 * trustee on the page linking its TOD ID, so a TOD ID two trustees on one page link is listed once.
 * Trustees compared on different pages that link the same TOD ID each list its rows, as each
 * compares its appointments.
 */
function findNotTranslated(
  compared: ComparedTrustee[],
  todResults: Map<number, TrusteeAppointmentsResult>,
): TrusteeDataDifference[] {
  const listed = new Set<string>();
  return compared.flatMap(({ trustee, truIds }) =>
    truIds.flatMap((todId) => {
      const result = todResults.get(Number(todId));
      if (!result || listed.has(todId)) return [];
      listed.add(todId);
      return [
        ...(result.skippedAppointments ?? []).map(({ atsAppointment }) =>
          notTranslatedRow(trustee, todId, atsAppointment, 'Skipped by the override file'),
        ),
        ...result.failedAppointments.map(({ atsAppointment, notes }) =>
          notTranslatedRow(trustee, todId, atsAppointment, notes.join('; ')),
        ),
      ];
    }),
  );
}

/**
 * Compares the appointments of the trustees compared on a page with the appointments the original
 * load would have created from their linked TOD records, and lists the TOD appointments the load
 * did not translate. One read each of TOD appointments, CAMS appointments and offices.
 */
async function compareAppointments(
  context: ApplicationContext,
  compared: ComparedTrustee[],
): Promise<TrusteeDataDifference[]> {
  if (compared.length === 0) return [];

  const todIds = [...new Set(compared.flatMap(({ truIds }) => truIds))];
  const todResults = await factory
    .getAtsGateway(context)
    .getTrusteeAppointmentsByIds(context, todIds.map(Number).filter(Number.isInteger));
  const camsAppointments = await factory
    .getTrusteeAppointmentsRepository(context)
    .getAppointmentsByTrusteeIds(compared.map(({ trustee }) => trustee.trusteeId));
  const districtToDivisions = buildDistrictToDivisionsMap(
    await factory.getOfficesGateway(context).getOffices(context),
  );

  const differences = compared.flatMap(({ trustee, truIds }) => {
    // In truIds order: the order the load read them, so its first-wins choice is repeated.
    const todAppointmentsById = new Map(
      truIds.flatMap((id) => {
        const result = todResults.get(Number(id));
        return result ? [[id, result.cleanAppointments] as const] : [];
      }),
    );
    return compareTrusteeAppointments(
      trustee,
      camsAppointments.filter((appointment) => appointment.trusteeId === trustee.trusteeId),
      todAppointmentsById,
      districtToDivisions,
    );
  });
  return [...differences, ...findNotTranslated(compared, todResults)];
}

/**
 * Compares one page of TOD trustees (ID greater than cursor) with the CAMS trustees linked to
 * them. An empty page means TOD is exhausted, so the run is finalized and nextCursor is null.
 */
async function processPage(
  context: ApplicationContext,
  runId: string,
  cursor: number | null,
  pageSize: number = PAGE_SIZE,
): Promise<{ nextCursor: number | null }> {
  await requireLock(context, runId);
  const { emailRecords, comparesFax } = await requireRun(context, runId);
  const ats = factory.getAtsGateway(context);
  const page = await ats.getTrusteesPage(context, cursor, pageSize, true);
  if (page.length === 0) {
    await finalizeRun(context, runId);
    return { nextCursor: null };
  }

  const pageIds = new Set(page.map((record) => String(record.ID)));
  const linkedTrustees = await factory
    .getTrusteesRepository(context)
    .findTrusteesByLegacyTruIds([...pageIds]);
  const linkedIds = new Set(linkedTrustees.flatMap((trustee) => trustee.legacy?.truIds ?? []));

  // A merged CAMS trustee can link TOD records that are not on this page. Fetch them so the
  // primary-record choice sees every linked record.
  const offPageIds = [...linkedIds]
    .filter((id) => !pageIds.has(id))
    .map(Number)
    .filter(Number.isInteger);
  const offPage = offPageIds.length > 0 ? await ats.getTrusteesByIds(context, offPageIds) : [];
  const recordsById = new Map<string, AtsTrusteeRecord>(
    [...page, ...offPage].map((record) => [String(record.ID), record]),
  );

  const differences: TrusteeDataDifference[] = [];
  const compared: ComparedTrustee[] = [];
  for (const trustee of linkedTrustees) {
    const truIds = trustee.legacy?.truIds ?? [];
    const linkedRecords = truIds
      .map((id) => recordsById.get(id))
      .filter((record): record is AtsTrusteeRecord => !!record);
    // Pages run in ascending ID order, so comparing only on the page that holds the trustee's
    // lowest linked TOD ID compares each trustee exactly once.
    const lowestId = Math.min(...linkedRecords.map((record) => record.ID));
    if (!pageIds.has(String(lowestId))) continue;
    compared.push({ trustee, truIds });
    differences.push(
      ...compareTrusteeProfile(trustee, linkedRecords, comparesFax),
      ...findDisagreeingTodRecords(trustee, linkedRecords, comparesFax),
    );
  }
  differences.push(...(await compareAppointments(context, compared)));
  const trusteesCompared = compared.length;

  const unlinked = page.filter((record) => !linkedIds.has(String(record.ID)));
  if (unlinked.length > 0) {
    const candidates = new Map(
      (
        await ats.getTodOnlyCandidates(
          context,
          unlinked.map((record) => record.ID),
        )
      ).map((candidate) => [candidate.id, candidate]),
    );
    differences.push(
      ...findTodOnly(
        unlinked.map((record) => ({
          record,
          inScope: candidates.has(record.ID),
          statusMissing: candidates.get(record.ID)?.statusMissing,
        })),
        linkedIds,
      ),
    );
  }

  await recordPage(
    context,
    runId,
    pageKeyFor(cursor),
    await withEmailOutcomes(
      context,
      emailRecords,
      await withCauses(context, differences, COMPARED_TRUSTEE_HISTORY_TYPES),
    ),
    trusteesCompared,
  );
  context.logger.info(
    MODULE_NAME,
    `Run ${runId}: page after ${cursor ?? 'start'} read ${page.length} TOD trustees, compared ${trusteesCompared}, found ${differences.length} differences.`,
  );
  return { nextCursor: page[page.length - 1].ID };
}

/**
 * Finds CAMS trustees with no TOD record, completes the run, then removes every older completed
 * run and releases the lock. Failures after completion are logged, not thrown, so a completed run
 * is never marked failed; an older run that could not be removed is removed by the next run.
 */
async function finalizeRun(context: ApplicationContext, runId: string): Promise<void> {
  const reportRepo = factory.getTrusteeDataReportRepository(context);
  const trustees = await factory.getTrusteesRepository(context).listTrustees();
  const linkedTodIds = [...new Set(trustees.flatMap((trustee) => trustee.legacy?.truIds ?? []))]
    .map(Number)
    .filter(Number.isInteger);
  const existingTodIds = new Set(
    (await factory.getAtsGateway(context).getTrusteesByIds(context, linkedTodIds)).map((record) =>
      String(record.ID),
    ),
  );
  const camsOnly = findCamsOnly(trustees, existingTodIds);
  await recordPage(
    context,
    runId,
    FINALIZE_PAGE_KEY,
    await withEmailOutcomes(
      context,
      (await requireRun(context, runId)).emailRecords,
      await withCauses(context, camsOnly, CAMS_ONLY_HISTORY_TYPES),
    ),
    0,
  );

  // A page recorded by an earlier release lacks the counts added since; it counts them as 0.
  const noCounts = summarize([], 0);
  const summary = (await reportRepo.readPageSummaries(runId))
    .map((page): TrusteeDataReportSummary => ({
      ...noCounts,
      ...page,
      fieldDifferencesByField: {
        ...noCounts.fieldDifferencesByField,
        ...page.fieldDifferencesByField,
      },
    }))
    .reduce(addSummaries, noCounts);
  const run = await requireRun(context, runId);
  await requireLock(context, runId);
  await reportRepo.upsertRun({
    ...run,
    status: 'completed',
    finishedAt: new Date().toISOString(),
    summary,
  });
  context.logger.info(
    MODULE_NAME,
    `Run ${runId} completed: ${camsOnly.length} CAMS trustees have no TOD record.`,
  );

  await removeOlderCompletedRuns(context, runId);
  try {
    await TrusteeDataReportLock.releaseRun(context, runId);
  } catch (error) {
    context.logger.warn(
      MODULE_NAME,
      `Run ${runId} completed but could not release the run lock; it goes stale after 2 hours: ${getCamsError(error, MODULE_NAME).message}`,
    );
  }
}

async function removeOlderCompletedRuns(context: ApplicationContext, runId: string) {
  const reportRepo = factory.getTrusteeDataReportRepository(context);
  let olderRunIds: string[];
  try {
    olderRunIds = (await reportRepo.listCompletedRunIds()).filter((id) => id !== runId);
  } catch (error) {
    context.logger.warn(
      MODULE_NAME,
      `Run ${runId} completed but could not list older runs to remove: ${getCamsError(error, MODULE_NAME).message}`,
    );
    return;
  }
  for (const olderRunId of olderRunIds) {
    try {
      await reportRepo.deleteRun(olderRunId);
    } catch (error) {
      context.logger.warn(
        MODULE_NAME,
        `Run ${runId} completed but could not remove older run ${olderRunId}: ${getCamsError(error, MODULE_NAME).message}`,
      );
    }
  }
}

/**
 * Marks a queued or running run failed and drops its partial results, leaving the previously
 * completed run untouched, then releases the lock if this run still holds it.
 *
 * A run that already finished is left as it is: a redelivered message, or a start replacing a
 * completed run whose lock release failed, must not turn completed results into a failure.
 * The run is rewritten as failed before its results are deleted, so a status check never sees
 * the run missing.
 */
async function failRun(context: ApplicationContext, runId: string, message: string): Promise<void> {
  const reportRepo = factory.getTrusteeDataReportRepository(context);
  const run = await reportRepo.readRun(runId);
  if (run?.status === 'completed' || run?.status === 'failed') {
    context.logger.warn(
      MODULE_NAME,
      `Run ${runId} already ${run.status}; not marking it failed (${message}).`,
    );
  } else {
    if (run) {
      await reportRepo.upsertRun({
        ...run,
        status: 'failed',
        finishedAt: new Date().toISOString(),
        failureMessage: message,
        summary: undefined,
      });
      await reportRepo.deleteRunResults(runId);
    }
    context.logger.error(MODULE_NAME, `Run ${runId} failed: ${message}`);
  }
  await TrusteeDataReportLock.releaseRun(context, runId);
}

const RunTrusteeDataReport = { startRun, processPage, failRun };

export default RunTrusteeDataReport;
