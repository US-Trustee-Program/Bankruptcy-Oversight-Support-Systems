import { ApplicationContext } from '../../types/basic';
import { getCamsErrorWithStack } from '../../../common-errors/error-utilities';
import { isNotFoundError } from '../../../common-errors/not-found-error';
import { BadRequestError } from '../../../common-errors/bad-request';
import {
  CamsPaginationResponse,
  CaseAppointmentDeleteFilter,
  CaseAppointmentUpsertOptions,
  ParkedAppointment,
  SurrogateAppointment,
  TrusteeCaseAppointmentsRepository,
} from '../../../use-cases/gateways.types';
import { BaseMongoRepository } from './utils/base-mongo-repository';
import QueryBuilder, { ConditionOrConjunction } from '../../../query/query-builder';
import QueryPipeline from '../../../query/query-pipeline';
import {
  CaseAppointment,
  CaseAppointmentDocumentType,
  CaseAppointmentInput,
  CaseDenormalizedFields,
  TrusteeCaseListItem,
} from '@common/cams/trustee-appointments';
import { createAuditRecord, SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { CamsUserReference } from '@common/cams/users';
import { Creatable } from '@common/cams/creatable';
import { TrusteeCasesSearchPredicate } from '@common/api/search';
import { CaseChapter, isCaseClosed, VALID_CASE_CHAPTERS } from '@common/cams/cases';
import { toMongoQuery } from './utils/mongo-query-renderer';
import { classifyRateLimitError } from './utils/mongo-adapter';
import { SENTINEL_TRUSTEE_ID } from '../../../use-cases/cases/sentinel-trustee';

const MODULE_NAME = 'TRUSTEE-CASE-APPOINTMENTS-MONGO-REPOSITORY';

// Partition key: caseId — for getByCaseId, getActiveByCaseId lookups
const CASE_COLLECTION = 'case-trustee-appointments';

// Partition key: trusteeId — for getCasesForTrustee aggregate
const TRUSTEE_COLLECTION = 'trustee-case-appointments';

const CASES_COLLECTION = 'cases';

const { using, and, or, orderBy } = QueryBuilder;
const { source } = QueryPipeline;

const apptDoc = source<CaseAppointmentDocument>(TRUSTEE_COLLECTION);

// Guards against ACMS/DXTR sub-codes (e.g. '7A', '7N') or other malformed
// values reaching CASE_APPOINTMENT documents. Chapter should already be
// normalized by the time it reaches this repository (see
// normalizeAcmsCaseChapter for the ACMS migration path).
function assertValidChapter(chapter: string | undefined): void {
  if (chapter === undefined) return;
  if (!VALID_CASE_CHAPTERS.includes(chapter as (typeof VALID_CASE_CHAPTERS)[number])) {
    throw new BadRequestError(MODULE_NAME, {
      message: `Invalid chapter value for case appointment: ${chapter}`,
      data: { chapter },
    });
  }
}

// The Mongo driver returns raw documents including Mongo's own _id, which is not part of the
// CaseAppointment type but is present at runtime and not stripped by the driver itself. That _id
// is only ever valid within the partition it was read from — a case may exist in two partitions
// (case-keyed and trustee-keyed), each with its own, independently-assigned _id — so a document
// read from one partition must never be spread into a write targeting either partition. Strip it
// here, at the read boundary, so it never leaks into any downstream caller's write payload; this
// is the fix for a leaked-_id bug that was previously patched only at one specific write call
// site (updateCaseAppointment) rather than at its actual source.
function stripMongoId(document: CaseAppointmentDocument): CaseAppointmentDocument {
  const { _id: _mongoId, ...rest } = document as CaseAppointmentDocument & { _id?: unknown };
  return rest;
}

const PARKED: CaseAppointmentDocumentType = 'CASE_APPOINTMENT_UNATTACHED';

// Every appointment row, placed or parked (case not yet in CAMS). Placeholder lookups need both
// (identity-task members are either), and deleteCaseAppointments must clear both.
const PLACED_AND_PARKED_DOCUMENT_TYPES: CaseAppointmentDocumentType[] = [
  'CASE_APPOINTMENT',
  'CASE_APPOINTMENT_UNATTACHED',
];

// Dates upsert never clears once recorded; see upsert.
const STICKY_DATE_FIELDS = ['unassignedOn', 'closedDate', 'reopenedDate'] as const;
type StickyDateField = (typeof STICKY_DATE_FIELDS)[number];

export type CaseAppointmentDocument = CaseAppointment & {
  documentType: CaseAppointmentDocumentType;
  acmsProfessionalId?: string;
  reason?: string;
  movedToCaseId?: string;
};

class CasePartitionRepository extends BaseMongoRepository {
  constructor(context: ApplicationContext) {
    super(context, MODULE_NAME, CASE_COLLECTION);
  }
  adapter<T>() {
    return this.getAdapter<T>();
  }
}

class TrusteePartitionRepository extends BaseMongoRepository {
  constructor(context: ApplicationContext) {
    super(context, MODULE_NAME, TRUSTEE_COLLECTION);
  }
  adapter<T>() {
    return this.getAdapter<T>();
  }
  collection<T>() {
    return this.client.database(this.databaseName).collection<T>(TRUSTEE_COLLECTION);
  }
}

export class TrusteeCaseAppointmentsMongoRepository implements TrusteeCaseAppointmentsRepository {
  private static referenceCount: number = 0;
  private static instance: TrusteeCaseAppointmentsMongoRepository | null = null;

  private readonly context: ApplicationContext;
  private readonly casePartition: CasePartitionRepository;
  private readonly trusteePartition: TrusteePartitionRepository;

  constructor(context: ApplicationContext) {
    this.context = context;
    this.casePartition = new CasePartitionRepository(context);
    this.trusteePartition = new TrusteePartitionRepository(context);
  }

  public static getInstance(context: ApplicationContext): TrusteeCaseAppointmentsMongoRepository {
    if (!TrusteeCaseAppointmentsMongoRepository.instance) {
      TrusteeCaseAppointmentsMongoRepository.instance = new TrusteeCaseAppointmentsMongoRepository(
        context,
      );
    }
    TrusteeCaseAppointmentsMongoRepository.referenceCount++;
    return TrusteeCaseAppointmentsMongoRepository.instance;
  }

  public static dropInstance() {
    if (TrusteeCaseAppointmentsMongoRepository.referenceCount > 0) {
      TrusteeCaseAppointmentsMongoRepository.referenceCount--;
    }
    if (TrusteeCaseAppointmentsMongoRepository.referenceCount < 1) {
      TrusteeCaseAppointmentsMongoRepository.instance?.casePartition.closeClient().then();
      TrusteeCaseAppointmentsMongoRepository.instance?.trusteePartition.closeClient().then();
      TrusteeCaseAppointmentsMongoRepository.instance = null;
    }
  }

  public release() {
    TrusteeCaseAppointmentsMongoRepository.dropInstance();
  }

  async getByCaseId(caseId: string): Promise<CaseAppointment[]> {
    try {
      const doc = using<CaseAppointmentDocument>();
      const query = and(
        doc('documentType').equals('CASE_APPOINTMENT'),
        doc('caseId').equals(caseId),
      );
      const results = await this.casePartition.adapter<CaseAppointmentDocument>().find(query);
      return results.map(stripMongoId);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to retrieve case appointments for case ${caseId}.`,
      });
    }
  }

  /**
   * Returns the case's active REAL appointment, if any — excludes placeholder rows (surrogate
   * fingerprint markers and ACMS SENTINEL_TRUSTEE_ID rows), both of which may coexist with a
   * real active appointment and with each other on the same case. `isSurrogate` uses `$ne`
   * (via notEqual), which matches documents where the field is absent as well as `false` —
   * required so rows written before this field existed are still treated as real.
   *
   * Sorted by assignedOn DESCENDING so that if more than one active appointment ever exists for
   * a case (a known, currently-unprevented race between concurrent writers resolving the same
   * case to different trustees — see CAMS-809's dual-active-appointment discussion), this
   * deterministically returns the MOST RECENTLY ASSIGNED one as authoritative, rather than an
   * arbitrary or stale row that can vary between calls. assignedOn is the court's own
   * appointment date (event.appointedDate), not a Cosmos write timestamp, making it the correct
   * domain tiebreaker — and it's the same field the {caseId, assignedOn} index (see
   * cosmos-collections.bicep) is built to serve.
   *
   * A createdOn-DESCENDING secondary sort was tried here and reverted (CAMS-809): createdOn is
   * only a Cosmos write timestamp, with no relationship to which of two same-assignedOn rows is
   * the domain-correct appointment, so it was silently picking an arbitrary row and presenting it
   * as deterministic rather than fixing anything. It also required widening the composite index
   * to {caseId, assignedOn, createdOn}, since Cosmos DB's Mongo API rejects any ORDER BY not
   * fully covered by one composite index.
   *
   * Fetches 2 rows (not 1) so a same-assignedOn tie can actually be detected and logged as a
   * WARNING for operator follow-up, instead of being silently resolved by whichever row Cosmos
   * happens to return first when the sort keys are equal.
   */
  async getActiveByCaseId(caseId: string): Promise<CaseAppointment | null> {
    try {
      const doc = using<CaseAppointmentDocument>();
      const query = and(
        doc('documentType').equals('CASE_APPOINTMENT'),
        doc('caseId').equals(caseId),
        doc('unassignedOn').notExists(),
        doc('trusteeId').notEqual(SENTINEL_TRUSTEE_ID),
        doc('isSurrogate').notEqual(true),
      );
      const sort = orderBy<CaseAppointmentDocument>(['assignedOn', 'DESCENDING']);
      const results = await this.casePartition
        .adapter<CaseAppointmentDocument>()
        .find(query, sort, 2);

      if (results.length > 1 && results[0].assignedOn === results[1].assignedOn) {
        this.context.logger.warn(
          MODULE_NAME,
          `AMBIGUOUS ACTIVE APPOINTMENT: case ${caseId} has multiple active, non-surrogate case ` +
            `appointments with the same assignedOn (${results[0].assignedOn}). Returning ` +
            `trusteeId ${results[0].trusteeId} (appointment id ${results[0].id}) arbitrarily — ` +
            `this choice is NOT guaranteed stable across calls. Investigate and resolve the ` +
            `duplicate active appointment for this case.`,
          {
            caseId,
            assignedOn: results[0].assignedOn,
            candidateIds: [results[0].id, results[1].id],
          },
        );
      }

      return results[0] ? stripMongoId(results[0]) : null;
    } catch (originalError) {
      if (isNotFoundError(originalError)) return null;
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to retrieve active case appointment for case ${caseId}.`,
      });
    }
  }

  async getCasesForTrustee(
    trusteeId: string,
    predicate: TrusteeCasesSearchPredicate,
  ): Promise<CamsPaginationResponse<TrusteeCaseListItem>> {
    try {
      const prePaginateMatch = toMongoQuery(this.buildPrePaginateMatch(trusteeId, predicate));

      const mongoAggregate = [
        { $match: prePaginateMatch },
        { $sort: { dateFiled: -1, caseId: 1 } },
        {
          $facet: {
            metadata: [{ $count: 'total' }],
            data: [
              { $skip: predicate.offset },
              { $limit: predicate.limit },
              {
                $lookup: {
                  from: CASES_COLLECTION,
                  localField: 'caseId',
                  foreignField: 'caseId',
                  as: '_case',
                },
              },
              { $unwind: { path: '$_case', preserveNullAndEmptyArrays: true } },
              {
                $addFields: {
                  _caseOrDefault: {
                    $ifNull: [
                      {
                        $cond: {
                          if: { $ifNull: ['$_case.movedToCaseId', false] },
                          then: null,
                          else: '$_case',
                        },
                      },
                      { caseTitle: 'Case not available', courtDivisionName: '' },
                    ],
                  },
                },
              },
              {
                $addFields: {
                  courtDivisionName: { $ifNull: ['$_caseOrDefault.courtDivisionName', ''] },
                  caseTitle: {
                    $ifNull: ['$_caseOrDefault.caseTitle', 'Case not available'],
                  },
                },
              },
              {
                $project: {
                  _id: 0,
                  caseId: 1,
                  caseStatus: 1,
                  chapter: 1,
                  dateFiled: 1,
                  appointedDate: 1,
                  courtDivisionName: 1,
                  caseTitle: 1,
                },
              },
            ],
          },
        },
      ];

      const collection = this.trusteePartition.collection<CaseAppointmentDocument>();
      const cursor = await collection.aggregate(mongoAggregate);
      const result = await cursor.next();

      return {
        metadata: result?.metadata?.[0] ?? { total: 0 },
        data: result?.data ?? [],
      };
    } catch (originalError) {
      // MongoDB surfaces the in-memory sort limit as a '$sort exceeded memory limit' message.
      const errorMessage =
        originalError instanceof Error ? originalError.message : String(originalError);
      if (errorMessage.includes('$sort exceeded memory limit')) {
        this.context.logger.error(
          MODULE_NAME,
          `MongoDB aggregate pipeline $sort exceeded 100MB memory limit for trustee ${trusteeId}. Review appointment count and data volume for this trustee.`,
        );
      }

      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to retrieve cases for trustee ${trusteeId}.`,
      });
    }
  }

  async getDistinctDivisionsForTrustee(trusteeId: string): Promise<string[]> {
    try {
      const doc = using<CaseAppointmentDocument>();
      // Parked rows (CASE_APPOINTMENT_UNATTACHED) carry the real trusteeId but their case is not
      // in CAMS yet, so they must not add divisions to a trustee's filter.
      const match = toMongoQuery(
        and(doc('documentType').equals('CASE_APPOINTMENT'), doc('trusteeId').equals(trusteeId)),
      );

      const mongoAggregate = [
        { $match: match },
        { $group: { _id: null, divisions: { $addToSet: '$courtDivisionCode' } } },
      ];

      const collection = this.trusteePartition.collection<CaseAppointmentDocument>();
      const cursor = await collection.aggregate(mongoAggregate);
      const result = await cursor.next();

      return (result?.divisions ?? []).filter((code: string | undefined) => !!code);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to retrieve distinct divisions for trustee ${trusteeId}.`,
      });
    }
  }

  private buildPrePaginateMatch(trusteeId: string, predicate: TrusteeCasesSearchPredicate) {
    const conditions: ConditionOrConjunction<CaseAppointmentDocument>[] = [
      // Parked rows (case not in CAMS yet) have the real trusteeId and a dateFiled; exclude them.
      apptDoc.field('documentType').equals('CASE_APPOINTMENT'),
      apptDoc.field('trusteeId').equals(trusteeId),
      apptDoc.field('unassignedOn').notExists(),
      apptDoc.field('dateFiled').exists(),
    ];

    if (predicate.caseStatus && predicate.caseStatus !== 'ALL') {
      conditions.push(apptDoc.field('caseStatus').equals(predicate.caseStatus));
    }
    if (predicate.chapters?.length) {
      conditions.push(apptDoc.field('chapter').contains(predicate.chapters));
    }
    if (predicate.filedDateFrom) {
      conditions.push(apptDoc.field('dateFiled').greaterThanOrEqual(predicate.filedDateFrom));
    }
    if (predicate.filedDateTo) {
      conditions.push(apptDoc.field('dateFiled').lessThanOrEqual(predicate.filedDateTo));
    }
    if (predicate.divisionCodes?.length) {
      conditions.push(apptDoc.field('courtDivisionCode').contains(predicate.divisionCodes));
    }

    return and(...conditions);
  }

  /**
   * documentType is part of the natural key, so a parked row (CASE_APPOINTMENT_UNATTACHED) and a
   * placed row for the same court appointment never overwrite each other.
   */
  async upsert(
    appointment: CaseAppointmentInput,
    documentType: CaseAppointmentDocumentType = 'CASE_APPOINTMENT',
    options: CaseAppointmentUpsertOptions = {},
  ): Promise<CaseAppointment> {
    assertValidChapter(appointment.chapter);

    // Defensive strip: CaseAppointmentInput's declared type has no _id field, but TypeScript's
    // excess-property check only fires on object literals, not variables — a caller spreading a
    // raw read result into this parameter would carry _id through undetected otherwise. See
    // stripMongoId's comment for why this partition's _id must never leak into either partition's
    // replaceOne payload below.
    const { _id: _mongoId, ...appointmentWithoutMongoId } = appointment as CaseAppointmentInput & {
      _id?: unknown;
    };

    const appointmentWithStatus: CaseAppointmentInput & { caseStatus?: 'OPEN' | 'CLOSED' } = {
      ...appointmentWithoutMongoId,
    };

    // Natural key for idempotent upsert — safe to replay on retry
    const doc = using<CaseAppointmentDocument>();
    const naturalKeyQuery = and(
      doc('documentType').equals(documentType),
      doc('caseId').equals(appointment.caseId),
      doc('trusteeId').equals(appointment.trusteeId),
      doc('assignedOn').equals(appointment.assignedOn),
    );

    // Dates already recorded are never cleared (cams-fd8qd.35, PR #3283 review): a replayed older
    // event for the same court appointment can lack unassignedOn, closedDate or reopenedDate, and
    // writing it as given would reopen the appointment or flip its caseStatus. Only a row missing
    // one of them pays for this read.
    if (STICKY_DATE_FIELDS.some((field) => !appointmentWithStatus[field])) {
      const stored = await this.findStoredStickyDates(naturalKeyQuery, appointment);
      for (const field of STICKY_DATE_FIELDS) {
        if (!appointmentWithStatus[field] && stored?.[field]) {
          appointmentWithStatus[field] = stored[field];
        }
      }
    }
    // A caller-derived close date applies only when the source and the stored row give none, so it
    // never replaces a court disposition.
    if (!appointmentWithStatus.unassignedOn && options.fallbackUnassignedOn) {
      appointmentWithStatus.unassignedOn = options.fallbackUnassignedOn;
    }

    // caseStatus follows the merged dates, whenever dateFiled is present (an enriched doc).
    if (appointmentWithStatus.dateFiled) {
      appointmentWithStatus.caseStatus = isCaseClosed(appointmentWithStatus) ? 'CLOSED' : 'OPEN';
    }

    const document = createAuditRecord<Creatable<CaseAppointmentDocument>>(
      { ...appointmentWithStatus, documentType },
      SYSTEM_USER_REFERENCE,
    );

    let result: CaseAppointment;
    try {
      const replaceResult = await this.casePartition
        .adapter<CaseAppointmentDocument>()
        .replaceOne(naturalKeyQuery, document as unknown as CaseAppointmentDocument, true);
      result = { ...document, id: replaceResult.id };
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to upsert case appointment for case ${appointment.caseId}.`,
      });
    }

    try {
      const secondaryDocument = { ...document, id: result.id } as CaseAppointmentDocument;
      await this.trusteePartition
        .adapter<CaseAppointmentDocument>()
        .replaceOne(naturalKeyQuery, secondaryDocument, true);
    } catch (secondaryError) {
      this.context.logger.error(
        MODULE_NAME,
        `Dual-write to trustee partition failed for case ${appointment.caseId}:`,
        secondaryError,
      );
      throw getCamsErrorWithStack(secondaryError, MODULE_NAME, {
        message: `Dual-write to trustee partition failed for case ${appointment.caseId}.`,
      });
    }

    return result;
  }

  private async findStoredStickyDates(
    naturalKeyQuery: ConditionOrConjunction<CaseAppointmentDocument>,
    appointment: CaseAppointmentInput,
  ): Promise<Pick<CaseAppointmentDocument, StickyDateField> | undefined> {
    try {
      const [stored] = await this.casePartition
        .adapter<CaseAppointmentDocument>()
        .find(naturalKeyQuery, undefined, 1);
      return stored;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to read case appointment for case ${appointment.caseId}.`,
      });
    }
  }

  /**
   * Atomically marks a case's active appointment as covered by an active trustee appointment, in
   * both partitions, without replacing the document: only checks.matchedTrusteeAppointment and the
   * audit fields change, so a concurrent reassignment or unassignment is never undone. Matches
   * only while the case is still assigned (no unassignedOn) to `appointment.trusteeId` on the
   * given court, division and chapter, with checks present. Idempotent, so a retry after a
   * failed trustee-partition write repairs it. Returns whether the case partition matched.
   */
  async markTrusteeAppointmentMatched(
    caseId: string,
    appointment: { trusteeId: string; courtId: string; courtDivisionCode: string; chapter: string },
    user: CamsUserReference,
  ): Promise<boolean> {
    const doc = using<CaseAppointmentDocument>();
    const query = and(
      doc('documentType').equals('CASE_APPOINTMENT'),
      doc('caseId').equals(caseId),
      doc('trusteeId').equals(appointment.trusteeId),
      doc('courtId').equals(appointment.courtId),
      doc('courtDivisionCode').equals(appointment.courtDivisionCode),
      // A task's chapter is a plain string; a value outside CaseChapter simply matches nothing.
      doc('chapter').equals(appointment.chapter as CaseChapter),
      doc('unassignedOn').notExists(),
      doc('checks').exists(),
    );
    const update = {
      $set: {
        'checks.matchedTrusteeAppointment': true,
        updatedOn: new Date().toISOString(),
        updatedBy: user,
      },
    };

    let matched: boolean;
    try {
      const result = await this.casePartition
        .adapter<CaseAppointmentDocument>()
        .updateMany(query, update);
      matched = result.matchedCount > 0;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to mark the trustee appointment matched for case ${caseId}.`,
      });
    }

    try {
      await this.trusteePartition.adapter<CaseAppointmentDocument>().updateMany(query, update);
    } catch (secondaryError) {
      throw getCamsErrorWithStack(secondaryError, MODULE_NAME, {
        message: `Failed to mark the trustee appointment matched for case ${caseId} in the trustee partition.`,
      });
    }

    return matched;
  }

  /**
   * The replaceOne filters in both partitions carry caseId (case-partition shard key) and
   * trusteeId (trustee-partition shard key) alongside id. A filter on id alone is a
   * cross-partition operation on Cosmos; when it times out on the trustee-partition write after
   * the case-partition write has committed, the old row is left stranded active there.
   */
  async updateCaseAppointment(appointment: CaseAppointment): Promise<CaseAppointment> {
    assertValidChapter(appointment.chapter);

    // getActiveByCaseId/getByCaseId strip Mongo's own _id at the read boundary (see
    // stripMongoId), so most callers no longer carry it here. findActiveMissingAppointedDate
    // is a genuine exception — it needs _id for cursor pagination, so it's honestly typed as
    // CaseAppointment & { _id: string } and does carry it through to callers like
    // backfill-case-appointment-dates.ts. Strip defensively here too, since this partition's
    // _id is only ever valid within THIS partition — the trustee partition's copy of the same
    // logical appointment has its own, independently-assigned _id — so it must never leak into
    // either partition's replaceOne payload below.
    const { _id: _caseAppointmentMongoId, ...appointmentWithoutMongoId } =
      appointment as CaseAppointment & {
        _id?: unknown;
      };

    // Compute caseStatus whenever dateFiled is present (enriched doc).
    const appointmentWithStatus = { ...appointmentWithoutMongoId };
    if (appointment.dateFiled) {
      appointmentWithStatus.caseStatus = isCaseClosed(appointment) ? 'CLOSED' : 'OPEN';
    }

    const updatedDocument: CaseAppointmentDocument = {
      ...appointmentWithStatus,
      documentType: 'CASE_APPOINTMENT',
      updatedBy: SYSTEM_USER_REFERENCE,
      updatedOn: new Date().toISOString(),
    };

    try {
      const doc = using<CaseAppointmentDocument>();
      const query = and(
        doc('documentType').equals('CASE_APPOINTMENT'),
        doc('id').equals(appointment.id),
        doc('caseId').equals(appointment.caseId),
        doc('trusteeId').equals(appointment.trusteeId),
      );
      await this.casePartition
        .adapter<CaseAppointmentDocument>()
        .replaceOne(query, updatedDocument);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to update case appointment ${appointment.id}.`,
      });
    }

    try {
      const doc = using<CaseAppointmentDocument>();
      const query = and(
        doc('documentType').equals('CASE_APPOINTMENT'),
        doc('id').equals(appointment.id),
        doc('caseId').equals(appointment.caseId),
        doc('trusteeId').equals(appointment.trusteeId),
      );
      await this.trusteePartition
        .adapter<CaseAppointmentDocument>()
        .replaceOne(query, updatedDocument);
    } catch (secondaryError) {
      this.context.logger.error(
        MODULE_NAME,
        `Dual-write update to trustee partition failed for appointment ${appointment.id}:`,
        secondaryError,
      );
      throw getCamsErrorWithStack(secondaryError, MODULE_NAME, {
        message: `Dual-write update to trustee partition failed for appointment ${appointment.id}.`,
      });
    }

    return updatedDocument;
  }

  /**
   * Idempotent per partition: delete(id)'s contract is "no row with this id in either
   * partition," and a partition that already has no matching row has already satisfied that —
   * throwing there is wrong. Critically, tolerating a missing case-partition copy lets the
   * trustee-partition delete still run, which is what un-sticks a surrogate whose two partition
   * copies have diverged (see existsInTrusteePartition's doc comment on this exact risk) instead
   * of leaving it stranded forever: remapPage's per-case catch would otherwise count the 404 as a
   * failure and leave the surrogate in place, so every future getSurrogatesByFingerprint call
   * rediscovers and re-fails the same case (CAMS-894).
   *
   * The filters carry caseId (case-partition shard key) and trusteeId (trustee-partition shard
   * key) alongside id so neither deleteOne is a cross-partition operation.
   */
  async delete(appointment: Pick<CaseAppointment, 'id' | 'caseId' | 'trusteeId'>): Promise<void> {
    const { id, caseId, trusteeId } = appointment;
    const doc = using<CaseAppointmentDocument>();
    const query = and(
      doc('id').equals(id),
      doc('caseId').equals(caseId),
      doc('trusteeId').equals(trusteeId),
    );
    try {
      await this.casePartition.adapter<CaseAppointmentDocument>().deleteOne(query);
    } catch (originalError) {
      if (!isNotFoundError(originalError)) {
        throw getCamsErrorWithStack(originalError, MODULE_NAME, {
          message: `Failed to delete case appointment ${id}.`,
        });
      }
      this.context.logger.warn(
        MODULE_NAME,
        `Case partition copy of appointment ${id} was already missing; recovered a dual-write divergence and continuing to delete the trustee partition copy.`,
      );
    }

    try {
      await this.trusteePartition.adapter<CaseAppointmentDocument>().deleteOne(query);
    } catch (secondaryError) {
      if (isNotFoundError(secondaryError)) {
        this.context.logger.warn(
          MODULE_NAME,
          `Trustee partition copy of appointment ${id} was already missing; recovered a dual-write divergence.`,
        );
        return;
      }
      this.context.logger.error(
        MODULE_NAME,
        `Dual-delete from trustee partition failed for appointment ${id}:`,
        secondaryError,
      );
      throw getCamsErrorWithStack(secondaryError, MODULE_NAME, {
        message: `Dual-delete from trustee partition failed for appointment ${id}.`,
      });
    }
  }

  async deleteCaseAppointments(filter: CaseAppointmentDeleteFilter): Promise<number> {
    if (filter.divisionCodes?.length === 0) return 0;
    try {
      const doc = using<CaseAppointmentDocument>();
      // Parked rows too: a delete must not leave rows for the heal to re-attach.
      const conditions: ConditionOrConjunction<CaseAppointmentDocument>[] = [
        doc('documentType').contains(PLACED_AND_PARKED_DOCUMENT_TYPES),
      ];
      if (filter.divisionCodes) {
        // A caseId starts with its division code (081-24-12345): one anchored prefix per division,
        // as cases.mongo.repository does for division filters.
        conditions.push(
          or(...filter.divisionCodes.map((code) => doc('caseId').regex(`^${code}-`))),
        );
      }
      if (filter.from) conditions.push(doc('assignedOn').greaterThanOrEqual(filter.from));
      if (filter.to) conditions.push(doc('assignedOn').lessThanOrEqual(filter.to));
      const query = and(...conditions);
      const deleted = await this.casePartition.adapter<CaseAppointmentDocument>().deleteMany(query);
      await this.trusteePartition.adapter<CaseAppointmentDocument>().deleteMany(query);
      return deleted;
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to delete case appointments.',
      });
    }
  }

  async findActiveMissingAppointedDate(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>> {
    type CaseAppointmentQueryable = CaseAppointmentDocument & { _id: string };
    const doc = using<CaseAppointmentQueryable>();
    const conditions = [
      doc('documentType').equals('CASE_APPOINTMENT'),
      doc('unassignedOn').notExists(),
      doc('appointedDate').notExists(),
    ];
    if (lastId) conditions.push(doc('_id').greaterThan(lastId));
    const query = and(...conditions);
    return this.findByCursor<CaseAppointmentQueryable>(query, {
      limit,
      sortField: '_id',
      sortDirection: 'ASCENDING',
    });
  }

  /**
   * Returns sentinel rows (trusteeId === SENTINEL_TRUSTEE_ID) for heal-sentinel-case-appointments.
   * Cursor-paginated on _id, same shape as findClosedAppointments/getAllCaseAppointments — NOT a
   * shrinking-set no-cursor query like getSurrogatesByFingerprint/TrusteeVerificationRemapUseCase.
   * A sentinel with no resolvable trustee-professional-ids mapping is left in place by the healing
   * use case rather than deleted, so without a cursor a page of permanently-unresolvable sentinels
   * would keep being re-fetched forever, starving any resolvable sentinels behind them in the
   * collection. The cursor guarantees forward progress through the whole population every run
   * regardless of how many rows any single page manages to resolve.
   */
  async findSentinelAppointments(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>> {
    type CaseAppointmentQueryable = CaseAppointmentDocument & { _id: string };
    const doc = using<CaseAppointmentQueryable>();
    const conditions = [
      doc('documentType').equals('CASE_APPOINTMENT'),
      doc('trusteeId').equals(SENTINEL_TRUSTEE_ID),
    ];
    if (lastId) conditions.push(doc('_id').greaterThan(lastId));
    const query = and(...conditions);
    return this.findByCursor<CaseAppointmentQueryable>(query, {
      limit,
      sortField: '_id',
      sortDirection: 'ASCENDING',
    });
  }

  async getAllCaseAppointments(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>> {
    type CaseAppointmentQueryable = CaseAppointmentDocument & { _id: string };
    const doc = using<CaseAppointmentQueryable>();
    const conditions = [doc('documentType').equals('CASE_APPOINTMENT')];
    if (lastId) conditions.push(doc('_id').greaterThan(lastId));
    const query = and(...conditions);
    return this.findByCursor<CaseAppointmentQueryable>(query, {
      limit,
      sortField: '_id',
      sortDirection: 'ASCENDING',
    });
  }

  /**
   * Returns real, soft-closed appointments (unassignedOn is populated) — excludes placeholder rows
   * (surrogate fingerprint markers and ACMS SENTINEL_TRUSTEE_ID rows), the same exclusion
   * getActiveByCaseId applies. Cursor-paginated on _id for resumability across pages of a single
   * run, same shape as findActiveMissingAppointedDate/getAllCaseAppointments.
   */
  async findClosedAppointments(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>> {
    type CaseAppointmentQueryable = CaseAppointmentDocument & { _id: string };
    const doc = using<CaseAppointmentQueryable>();
    const conditions = [
      doc('documentType').equals('CASE_APPOINTMENT'),
      doc('unassignedOn').exists(),
      doc('trusteeId').notEqual(SENTINEL_TRUSTEE_ID),
      doc('isSurrogate').notEqual(true),
    ];
    if (lastId) conditions.push(doc('_id').greaterThan(lastId));
    const query = and(...conditions);
    return this.findByCursor<CaseAppointmentQueryable>(query, {
      limit,
      sortField: '_id',
      sortDirection: 'ASCENDING',
    });
  }

  async updateCaseFields(caseId: string, fields: CaseDenormalizedFields): Promise<void> {
    assertValidChapter(fields.chapter);

    const doc = using<CaseAppointmentDocument>();
    const query = and(doc('documentType').equals('CASE_APPOINTMENT'), doc('caseId').equals(caseId));

    // Update fields: do NOT include source (being removed in follow-up)
    const updateFields = {
      dateFiled: fields.dateFiled,
      caseStatus: fields.caseStatus,
      chapter: fields.chapter,
      courtDivisionCode: fields.courtDivisionCode,
    };

    // Update case partition with updateMany to hit ALL appointments for this case
    try {
      await this.casePartition
        .adapter<CaseAppointmentDocument>()
        .updateMany(query, updateFields as unknown as Partial<CaseAppointmentDocument>);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to update case fields for case ${caseId} in case partition.`,
      });
    }

    // Fetch all appointments from case partition to extract unique trusteeIds
    let caseAppointments: CaseAppointmentDocument[];
    try {
      caseAppointments = await this.casePartition.adapter<CaseAppointmentDocument>().find(query);
    } catch (readError) {
      throw getCamsErrorWithStack(readError, MODULE_NAME, {
        message: `Failed to read case appointments for case ${caseId} to determine trustee partitions.`,
      });
    }

    // Deduplicate trusteeIds
    const uniqueTrusteeIds = [...new Set(caseAppointments.map((appt) => appt.trusteeId))];

    // For each unique trusteeId, issue a targeted updateMany to trustee partition
    for (const trusteeId of uniqueTrusteeIds) {
      try {
        const trusteeQuery = and(
          doc('documentType').equals('CASE_APPOINTMENT'),
          doc('caseId').equals(caseId),
          doc('trusteeId').equals(trusteeId),
        );
        await this.trusteePartition
          .adapter<CaseAppointmentDocument>()
          .updateMany(trusteeQuery, updateFields as unknown as Partial<CaseAppointmentDocument>);
      } catch (secondaryError) {
        this.context.logger.error(
          MODULE_NAME,
          `Dual-write updateCaseFields to trustee partition failed for case ${caseId} trustee ${trusteeId}:`,
          secondaryError,
        );
        throw getCamsErrorWithStack(secondaryError, MODULE_NAME, {
          message: `Failed to update case fields for case ${caseId} in trustee partition.`,
        });
      }
    }
  }

  /**
   * Scoped to a real trusteeId. For the fingerprint-keyed surrogate lookup, use getSurrogatesByFingerprint
   * instead, which filters isSurrogate in the query itself rather than leaving callers to
   * post-filter by convention.
   */
  async getActiveByTrusteeIdFromTrusteePartition(
    trusteeId: string,
  ): Promise<Array<CaseAppointment>> {
    const doc = using<CaseAppointmentDocument>();
    const query = and(
      doc('documentType').equals('CASE_APPOINTMENT'),
      doc('trusteeId').equals(trusteeId),
      doc('unassignedOn').notExists(),
    );
    const results = await this.trusteePartition.adapter<CaseAppointmentDocument>().find(query);
    return results.map(stripMongoId);
  }

  /**
   * Returns every surrogate CaseAppointment sharing the given fingerprint — the cases affected
   * by a pending trustee mismatch. A surrogate's trusteeId is set to the fingerprint itself
   * (see writeSurrogateAppointment in sync-trustee-case-appointments.ts), so this queries the
   * same trustee partition as getActiveByTrusteeIdFromTrusteePartition but filters isSurrogate
   * in the query itself, making "these rows are membership markers, not a real trustee's
   * appointments" a property of the method rather than a convention callers must remember to
   * apply themselves. Disposed (closed) surrogates are included: a case whose placeholder was
   * written already closed is still a member of its identity task and must be remapped on approval.
   * Parked placeholders (CASE_APPOINTMENT_UNATTACHED, case not yet in CAMS) are included too, and
   * keep their documentType so callers can tell them apart.
   */
  async getSurrogatesByFingerprint(fingerprint: string): Promise<Array<SurrogateAppointment>> {
    const doc = using<CaseAppointmentDocument>();
    const query = and(
      doc('documentType').contains(PLACED_AND_PARKED_DOCUMENT_TYPES),
      doc('trusteeId').equals(fingerprint),
      doc('isSurrogate').equals(true),
    );
    const results = await this.trusteePartition.adapter<CaseAppointmentDocument>().find(query);
    return results.map(stripMongoId);
  }

  /**
   * Batched sibling of getSurrogatesByFingerprint — one query for many fingerprints instead of
   * one query per fingerprint, so a caller building a list (e.g. the verification list endpoint)
   * doesn't run an N+1 query per row. Callers group the flat result by trusteeId themselves.
   */
  async getSurrogatesByFingerprints(fingerprints: string[]): Promise<Array<SurrogateAppointment>> {
    if (fingerprints.length === 0) return [];
    const doc = using<CaseAppointmentDocument>();
    const query = and(
      doc('documentType').contains(PLACED_AND_PARKED_DOCUMENT_TYPES),
      doc('trusteeId').contains(fingerprints),
      doc('isSurrogate').equals(true),
    );
    const results = await this.trusteePartition.adapter<CaseAppointmentDocument>().find(query);
    return results.map(stripMongoId);
  }

  /**
   * Heal's page of parked rows: CASE_APPOINTMENT_UNATTACHED filed on or after dateFiledFrom,
   * cursor-paginated on _id. Reads the trustee partition, where the out-of-band
   * documentType_1_dateFiled_1 index (index-trustee-case-appointments.js) supports it. A cursor,
   * not a shrinking set: rows whose case is still missing stay parked and would otherwise be
   * re-read forever.
   */
  async findParkedFiledOnOrAfter(
    dateFiledFrom: string,
    lastId: string | null,
    limit: number,
  ): Promise<Array<ParkedAppointment>> {
    type ParkedQueryable = CaseAppointmentDocument & { _id: string };
    const doc = using<ParkedQueryable>();
    const conditions = [
      doc('documentType').equals(PARKED),
      doc('dateFiled').greaterThanOrEqual(dateFiledFrom),
    ];
    if (lastId) conditions.push(doc('_id').greaterThan(lastId));
    try {
      const sortSpec = QueryBuilder.orderBy<ParkedQueryable>(['_id', 'ASCENDING']);
      return await this.trusteePartition
        .adapter<ParkedQueryable>()
        .find(and(...conditions), sortSpec, limit);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to retrieve parked case appointments.',
      });
    }
  }

  /**
   * Parked rows filed on exactly dateFiled. Heal counts the rows that aged out of its window on
   * this run (dateFiled one day before the window start) as abandoned.
   */
  async countParkedFiledOn(dateFiled: string): Promise<number> {
    const doc = using<CaseAppointmentDocument>();
    try {
      return await this.trusteePartition
        .adapter<CaseAppointmentDocument>()
        .countDocuments(
          and(doc('documentType').equals(PARKED), doc('dateFiled').equals(dateFiled)),
        );
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to count parked case appointments.',
      });
    }
  }

  /**
   * True when a document matching this exact natural key (documentType + caseId + trusteeId +
   * assignedOn) exists in the trustee partition — used to detect dual-write divergence (see
   * applyResolvedTrustee in sync-trustee-case-appointments.ts): upsert()/updateCaseAppointment()
   * write casePartition then trusteePartition sequentially, so a transient failure on the second
   * write after the first succeeds can leave casePartition showing the trustee active while
   * trusteePartition never received the matching row. getActiveByCaseId only reads casePartition,
   * so without this check a retry would silently treat the case as already handled and never
   * repair trusteePartition. Scoped by the full natural key, not just caseId+trusteeId, since a
   * stale trusteePartition row from a PRIOR assignedOn is not evidence this write succeeded.
   */
  async existsInTrusteePartition(
    caseId: string,
    trusteeId: string,
    assignedOn: string,
  ): Promise<boolean> {
    const doc = using<CaseAppointmentDocument>();
    const query = and(
      doc('documentType').equals('CASE_APPOINTMENT'),
      doc('caseId').equals(caseId),
      doc('trusteeId').equals(trusteeId),
      doc('assignedOn').equals(assignedOn),
    );
    const results = await this.trusteePartition
      .adapter<CaseAppointmentDocument>()
      .find(query, undefined, 1);
    return results.length > 0;
  }

  /**
   * Finds every trustee-partition row for this case that is still active there although
   * casePartition has it closed - the mirror-direction divergence to existsInTrusteePartition's
   * same-trustee check. A soft-close (a reassignment closing the old trustee's row, or a
   * same-trustee event on a different assignedOn closing the current row) writes casePartition
   * then trusteePartition sequentially and non-transactionally. A transient failure on the
   * trusteePartition write after casePartition already committed means a retry's
   * getActiveByCaseId (casePartition-only) sees nothing active for this case, so the row would
   * be left permanently active in trusteePartition with no telemetry.
   *
   * A row closed in casePartition but open in trusteePartition is divergent whichever trustee it
   * belongs to, so no trustee is excluded. Every match is returned, not just the first: more than
   * one row can be stranded, and a later retry takes the same-trustee early return and would
   * never rescan.
   *
   * Reads the case's rows from casePartition (sharded by caseId, so one physical partition) and
   * checks each closed row with a point lookup in trusteePartition that carries the shard key
   * (trusteeId). The previous form queried trusteePartition by caseId alone, which fans out
   * across every physical partition even with the caseId_1 index and timed out under RU
   * pressure, sending reassignment events to the DLQ after retry exhaustion. A trusteePartition
   * row with no casePartition counterpart at all is not detected here.
   */
  async findStrandedActiveInTrusteePartition(caseId: string): Promise<CaseAppointment[]> {
    const caseRows = await this.getByCaseId(caseId);
    const closedRows = caseRows.filter((row) => !!row.unassignedOn);

    const doc = using<CaseAppointmentDocument>();
    const stranded: CaseAppointment[] = [];
    for (const closedRow of closedRows) {
      const query = and(
        doc('documentType').equals('CASE_APPOINTMENT'),
        doc('caseId').equals(caseId),
        doc('trusteeId').equals(closedRow.trusteeId),
        doc('assignedOn').equals(closedRow.assignedOn),
        doc('unassignedOn').notExists(),
      );
      const results = await this.trusteePartition
        .adapter<CaseAppointmentDocument>()
        .find(query, undefined, 1);
      if (results[0]) {
        stranded.push(stripMongoId(results[0]));
      }
    }
    return stranded;
  }

  async replaceOneInTrusteePartition(
    query: { caseId: string; trusteeId: string; assignedOn: string },
    document: CaseAppointmentDocument,
  ): Promise<void> {
    try {
      const doc = using<CaseAppointmentDocument>();
      const naturalKeyQuery = and(
        doc('documentType').equals('CASE_APPOINTMENT'),
        doc('caseId').equals(query.caseId),
        doc('trusteeId').equals(query.trusteeId),
        doc('assignedOn').equals(query.assignedOn),
      );
      await this.trusteePartition
        .adapter<CaseAppointmentDocument>()
        .replaceOne(naturalKeyQuery, document, true);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to write to trustee partition for case ${query.caseId}.`,
      });
    }
  }

  // Inverse of replaceOneInTrusteePartition — repairs a case-partition document
  // missing for a case-trusteeId-assignedOn triple that exists in the trustee
  // partition (see findAppointmentIdPairsByChapter's caseApptId: null result).
  async replaceOneInCasePartition(
    query: { caseId: string; trusteeId: string; assignedOn: string },
    document: CaseAppointmentDocument,
  ): Promise<void> {
    try {
      const doc = using<CaseAppointmentDocument>();
      const naturalKeyQuery = and(
        doc('documentType').equals('CASE_APPOINTMENT'),
        doc('caseId').equals(query.caseId),
        doc('trusteeId').equals(query.trusteeId),
        doc('assignedOn').equals(query.assignedOn),
      );
      await this.casePartition
        .adapter<CaseAppointmentDocument>()
        .replaceOne(naturalKeyQuery, document, true);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to write to case partition for case ${query.caseId}.`,
      });
    }
  }

  private async findByCursor<T>(
    query: ConditionOrConjunction<T>,
    options: { limit: number; sortField: keyof T; sortDirection: 'ASCENDING' | 'DESCENDING' },
  ): Promise<T[]> {
    try {
      const sortSpec = QueryBuilder.orderBy<T>([options.sortField, options.sortDirection]);
      return await this.casePartition.adapter<T>().find(query, sortSpec, options.limit);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to retrieve case appointments by cursor.',
      });
    }
  }

  // matchChapter (and, pre-fix, the raw chapter values these methods read/write)
  // is intentionally a plain string, not CaseChapter — its entire purpose is
  // matching invalid legacy ACMS chapter codes (e.g. '7A', 'AC') that are not
  // valid CaseChapter values.
  //
  // caseApptId is null when the case partition has no matching document for
  // an active trustee-partition document (a partition-parity drift — see
  // heal()'s similar repair for the mechanism this mirrors). The caller
  // (applyChapterFix) is responsible for repairing that drift by creating the
  // missing case-partition document — this method only detects the gap, it
  // never writes.
  async findAppointmentIdPairsByChapter(
    matchChapter: string,
    limit: number,
  ): Promise<Array<{ trusteeApptId: string; caseApptId: string | null }>> {
    try {
      // Sourced exclusively from the trustee partition: it has an out-of-band
      // index on chapter alone (see
      // ops/cloud-deployment/lib/cosmos/mongo/index-trustee-case-appointments.js's
      // chapter_1 index) supporting this $match. documentType is deliberately
      // NOT part of the $match or that index. Parked rows
      // (CASE_APPOINTMENT_UNATTACHED, cases not yet in CAMS) still never match:
      // this method looks for invalid legacy chapter codes, and upsert runs
      // assertValidChapter on every write, so a parked row always carries a
      // valid chapter. Including documentType would only require a wider
      // (and, without a compound index covering it, unindexed) match.
      // An earlier version of this comment claimed a chapter-supporting
      // index already existed — it did not; querying an unindexed chapter
      // field on this trusteeId-sharded collection forced Cosmos to fan an
      // unindexed scan out across every physical partition on every call,
      // which is what caused sustained RU throttling in production even at
      // a 100-document $limit (RU is charged per document examined, not
      // returned, so a small $limit does not bound the cost of an unindexed
      // $match). The case partition has no chapter index either and times
      // out under a direct filter scan at production data volumes, so its
      // matching documents are found here via a server-side $lookup on the
      // natural key instead — never queried by chapter directly.
      //
      // The $lookup uses ONLY the simple localField/foreignField/as form on
      // caseId (case-trustee-appointments's shard key and an indexed field —
      // the same indexed-join pattern already proven by getCasesForTrustee's
      // $lookup into the cases collection). Cosmos DB's MongoDB API rejects
      // a $lookup with a `pipeline` option at all (even combined with
      // localField/foreignField) with "pipeline not supported" (code 115,
      // CommandNotSupported) — confirmed against this Cosmos account in
      // production. All further narrowing (documentType, trusteeId,
      // assignedOn) therefore happens client-side in the subsequent
      // $addFields/$filter stage instead of inside the $lookup.
      //
      // A $expr-based match on all three natural-key fields was considered
      // and rejected: $expr comparisons are not guaranteed to use an index
      // the way plain field-equality matching does, and an unindexed
      // per-document lookup at 10,000 documents/batch would risk
      // reproducing the exact RU/timeout problem this whole query exists to
      // avoid. caseId alone narrows to at most a handful of documents (all
      // appointments for that case), which the $filter stage then narrows
      // further by documentType + trusteeId + assignedOn — cheap once
      // caseId has already done the expensive part of the filtering.
      const mongoAggregate = [
        {
          $match: {
            chapter: matchChapter,
          },
        },
        { $limit: limit },
        {
          $lookup: {
            from: CASE_COLLECTION,
            localField: 'caseId',
            foreignField: 'caseId',
            as: '_caseAppts',
          },
        },
        {
          $addFields: {
            // $arrayElemAt over $filter (not the array-expression form of
            // $first) matches the pattern already used and proven against
            // this Cosmos account elsewhere in this codebase — see
            // trustee-appointments.mongo.repository.ts and
            // mongo-aggregate-renderer.ts for the same construct.
            _caseAppt: {
              $arrayElemAt: [
                {
                  $filter: {
                    input: '$_caseAppts',
                    as: 'candidate',
                    cond: {
                      $and: [
                        { $eq: ['$$candidate.documentType', 'CASE_APPOINTMENT'] },
                        { $eq: ['$$candidate.trusteeId', '$trusteeId'] },
                        { $eq: ['$$candidate.assignedOn', '$assignedOn'] },
                      ],
                    },
                  },
                },
                0,
              ],
            },
          },
        },
        {
          $project: {
            _id: 0,
            trusteeApptId: '$_id',
            caseApptId: { $ifNull: ['$_caseAppt._id', null] },
          },
        },
      ];

      const collection = this.trusteePartition.collection<CaseAppointmentDocument>();
      const cursor = await collection.aggregate(mongoAggregate);
      const results = (await cursor.toArray()) as unknown as Array<{
        trusteeApptId: string;
        caseApptId: string | null;
      }>;
      return results.map((result) => ({
        trusteeApptId: String(result.trusteeApptId),
        caseApptId: result.caseApptId === null ? null : String(result.caseApptId),
      }));
    } catch (originalError) {
      // This aggregate runs directly against the collection (bypassing
      // BaseMongoRepository's adapter), so it must classify RU-throttling
      // itself via the same helper handleError uses, rather than
      // reimplementing the classification here.
      const rateLimitError = classifyRateLimitError(originalError, MODULE_NAME);
      if (rateLimitError) {
        throw rateLimitError;
      }
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to find case appointment id pairs by chapter ${matchChapter}.`,
      });
    }
  }

  // Fixes both partitions for each id pair. Each partition write is independently
  // try/caught (matching updateCaseFields's convention) so a failure names which
  // partition it came from. If the trustee-partition write succeeds but a later
  // step then fails, the two collections are left divergent for this page until
  // the writer's caller retries — retrying is safe: applyChapterFix only ever
  // matches documents still carrying matchChapter, so a completed partition's
  // documents simply no longer match and are silently skipped on retry.
  //
  // A pair with caseApptId: null (see findAppointmentIdPairsByChapter) means the
  // case partition has no document for this trustee-partition appointment — a
  // partition-parity drift. For 'rename', this is repaired by creating the
  // missing case-partition document with the chapter already corrected (one
  // combined write, not create-then-update), copying the trustee-partition
  // document's own fields as the source of truth, mirroring heal()'s existing
  // partition-repair mechanism (replaceOneInTrusteePartition) in the opposite
  // direction. For 'delete', a null caseApptId means there is nothing to delete
  // on the case side — it's skipped, not repaired, since deletion's goal (no
  // case-partition document with this chapter) is already satisfied.
  async applyChapterFix(
    idPairs: Array<{ trusteeApptId: string; caseApptId: string | null }>,
    operation: 'rename' | 'delete',
    matchChapter: string,
    setChapter?: string,
  ): Promise<{ modifiedCount: number }> {
    // See findAppointmentIdPairsByChapter — matchChapter (and, pre-fix, chapter)
    // must accept legacy invalid codes, so chapter is widened to a plain string.
    type CaseAppointmentQueryable = Omit<CaseAppointmentDocument, 'chapter'> & {
      _id: string;
      chapter?: string;
    };

    const trusteeIds = idPairs.map((pair) => pair.trusteeApptId);
    const existingCaseIds = idPairs
      .map((pair) => pair.caseApptId)
      .filter((caseApptId): caseApptId is string => caseApptId !== null);
    const missingCasePairs = idPairs.filter((pair) => pair.caseApptId === null);

    if (operation === 'rename') {
      assertValidChapter(setChapter);
    }

    let trusteeModifiedCount: number;
    try {
      const trusteeDoc = using<CaseAppointmentQueryable>();
      const trusteeQuery = and(
        trusteeDoc('_id').contains(trusteeIds),
        trusteeDoc('documentType').equals('CASE_APPOINTMENT'),
        trusteeDoc('chapter').equals(matchChapter),
      );
      if (operation === 'rename') {
        const result = await this.trusteePartition
          .adapter<CaseAppointmentQueryable>()
          .updateMany(trusteeQuery, { $set: { chapter: setChapter } });
        trusteeModifiedCount = result.modifiedCount;
      } else {
        trusteeModifiedCount = await this.trusteePartition
          .adapter<CaseAppointmentQueryable>()
          .deleteMany(trusteeQuery);
      }
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: `Failed to apply chapter fix (${operation}) for chapter ${matchChapter} in trustee partition.`,
      });
    }

    if (existingCaseIds.length > 0) {
      try {
        const caseDoc = using<CaseAppointmentQueryable>();
        const caseQuery = and(
          caseDoc('_id').contains(existingCaseIds),
          caseDoc('documentType').equals('CASE_APPOINTMENT'),
          caseDoc('chapter').equals(matchChapter),
        );
        if (operation === 'rename') {
          await this.casePartition
            .adapter<CaseAppointmentQueryable>()
            .updateMany(caseQuery, { $set: { chapter: setChapter } });
        } else {
          await this.casePartition.adapter<CaseAppointmentQueryable>().deleteMany(caseQuery);
        }
      } catch (originalError) {
        throw getCamsErrorWithStack(originalError, MODULE_NAME, {
          message: `Failed to apply chapter fix (${operation}) for chapter ${matchChapter} in case partition.`,
        });
      }
    }

    if (operation === 'rename' && missingCasePairs.length > 0) {
      await this.repairMissingCasePartitionDocuments(
        missingCasePairs.map((pair) => pair.trusteeApptId),
        setChapter as string,
      );
    }

    return { modifiedCount: trusteeModifiedCount };
  }

  // Repairs partition-parity drift found by findAppointmentIdPairsByChapter:
  // reads each trustee-partition document that had no case-partition
  // counterpart, and creates the missing case-partition document from it —
  // with the chapter already set to its corrected value, since the whole
  // point of this repair is bringing the case partition in line with a
  // rename this same call is already applying to the trustee partition.
  private async repairMissingCasePartitionDocuments(
    trusteeApptIds: string[],
    correctedChapter: string,
  ): Promise<void> {
    let trusteeDocs: Array<CaseAppointmentDocument & { _id: string }>;
    try {
      const doc = using<CaseAppointmentDocument & { _id: string }>();
      const query = doc('_id').contains(trusteeApptIds);
      trusteeDocs = await this.trusteePartition
        .adapter<CaseAppointmentDocument & { _id: string }>()
        .find(query);
    } catch (originalError) {
      throw getCamsErrorWithStack(originalError, MODULE_NAME, {
        message: 'Failed to read trustee partition documents needed to repair partition drift.',
      });
    }

    for (const trusteeDoc of trusteeDocs) {
      const { _id: _unused, ...documentFields } = trusteeDoc;
      const repairedDocument = {
        ...documentFields,
        chapter: correctedChapter,
        documentType: 'CASE_APPOINTMENT' as const,
      } as CaseAppointmentDocument;

      try {
        await this.replaceOneInCasePartition(
          {
            caseId: trusteeDoc.caseId,
            trusteeId: trusteeDoc.trusteeId,
            assignedOn: trusteeDoc.assignedOn,
          },
          repairedDocument,
        );
      } catch (originalError) {
        // replaceOneInCasePartition already wraps the underlying error with a
        // descriptive CamsError — log for operational visibility and let it
        // propagate rather than rewrap (getCamsErrorWithStack preserves the
        // original message for an already-CamsError input, so rewrapping here
        // would not have changed the thrown message anyway).
        this.context.logger.error(
          MODULE_NAME,
          `Failed to repair missing case partition document for case ${trusteeDoc.caseId}:`,
          originalError,
        );
        throw originalError;
      }
    }
  }
}
