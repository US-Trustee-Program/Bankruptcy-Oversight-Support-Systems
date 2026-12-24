import {
  PermissionHolding,
  RoleAssignmentAuditEntry,
  UserRoleAssignment,
  PermissionScope,
} from '@common/cams/user-access';
import { CamsRoleType } from '@common/cams/roles';
import {
  DataflowFailureNoticeLastFailureKind,
  DataflowFailureNoticeWebhookStatus,
} from '@common/cams/system-config';
import {
  TrusteeDataDifference,
  TrusteeDataDifferenceCategory,
  TrusteeDataReportRun,
  TrusteeDataReportSummary,
  StoredTrusteeDataReportSummary,
} from '@common/cams/trustee-data-report';
import { ApplicationContext } from '../adapters/types/basic';
import { LoggerImpl } from '../adapters/services/logger.service';
import { AtsTrusteeRecord, TrusteeAppointmentsResult } from '../adapters/types/ats.types';
import { DbTableFieldSpec, QueryResults } from '../adapters/types/database';
import {
  ConsolidationOrder,
  Order,
  OrderStatus,
  RawOrderSync,
  TransferOrder,
  TransferOrderAction,
} from '@common/cams/orders';
import { ConsolidationTo, ConsolidationFrom, TransferFrom, TransferTo } from '@common/cams/events';
import { CaseHistory } from '@common/cams/history';
import { CaseDocket, CaseNote, SyncedCase } from '@common/cams/cases';
import {
  CasesSearchPredicate,
  OfficeAssigneePredicate,
  OfficeUserRolesPredicate,
  OrdersSearchPredicate,
  RoleAssignmentAuditSearchPredicate,
  TrusteeCasesSearchPredicate,
} from '@common/api/search';
import {
  AttorneyUser,
  PrivilegedIdentityUser,
  CamsUserGroup,
  CamsUserReference,
  Staff,
  UserGroup,
} from '@common/cams/users';
import { UstpOfficeDetails } from '@common/cams/offices';
import { CaseAssignment } from '@common/cams/assignments';
import {
  TrusteeChangeNotificationEvent,
  TrusteeDataReportStartMessage,
  TrusteeVerificationRemapMessage,
} from '@common/cams/dataflow-events';
import { CamsSession } from '@common/cams/session';
import { ConditionOrConjunction, Projection, Query, SortSpec } from '../query/query-builder';
import { AcmsConsolidation, AcmsPredicate } from './dataflows/migrate-consolidations';
import { Pipeline } from '../query/query-pipeline';
import { ResourceActions } from '@common/cams/actions';
import { OfficeStaff } from '../adapters/gateways/mongo/offices.mongo.repository';
import {
  AppointmentStatus,
  Trustee,
  TrusteeHistory,
  TrusteeDigestHistory,
  TrusteeInput,
  TrusteeOversightAssignment,
  TrusteeSummary,
  ZoomInfo,
} from '@common/cams/trustees';
import { TrusteeNote } from '@common/cams/trustee-notes';
import {
  CaseAppointment,
  CaseAppointmentDocumentType,
  CaseAppointmentInput,
  CaseDenormalizedFields,
  TrusteeAppointment,
  TrusteeAppointmentInput,
  TrusteeCaseListItem,
} from '@common/cams/trustee-appointments';
import {
  TrusteeMatchVerification,
  TrusteeMatchVerificationSearchResult,
} from '@common/cams/trustee-match-verification';
import {
  AppointmentTaskKey,
  AppointmentTaskReason,
  TrusteeAppointmentVerification,
} from '@common/cams/trustee-appointment-verification';
import {
  TrusteeUpcomingKeyDates,
  TrusteeUpcomingKeyDatesHistory,
} from '@common/cams/trustee-upcoming-key-dates';
import { TrusteeStaff, TrusteeStaffInput } from '@common/cams/trustee-staff';
import { Auditable } from '@common/cams/auditable';
import { BankList, BankListItem, BankruptcySoftwareList } from '@common/cams/lists';
import { Creatable } from '@common/cams/creatable';
import { Identifiable } from '@common/cams/document';
import { BankAuditHistory, BankProfile } from '@common/cams/banks';
import {
  BankruptcySoftwareAuditHistory,
  BankruptcySoftwareProfile,
} from '@common/cams/bankruptcy-software';
import {
  TrusteeProfessionalId,
  TrusteeProfessionalIdSummary,
} from './dataflows/trustee-professional-ids.types';
import { TrusteeVariation } from '@common/cams/trustee-variation';
import {
  Notification,
  NotificationRecipient,
  NotificationRoutingRecord,
  NotificationRoutingUpdateInput,
  NotificationRoutingAuditHistory,
  TrusteeChangeSet,
} from '@common/cams/notifications';

export type ReplaceResult = {
  id: string;
  modifiedCount: number;
  upsertedCount: number;
};

export type UpdateResult = {
  modifiedCount: number;
  matchedCount: number;
};

export type BulkReplaceResult = {
  id?: string;
  insertedCount: number;
  matchedCount: number;
  modifiedCount: number;
  deletedCount: number;
  upsertedCount: number;
  upsertedIds: Record<string, unknown>;
  insertedIds: Record<string, unknown>;
};

export interface Releasable {
  release: () => void;
}

interface Creates<T, R = void> {
  create(data: T): Promise<R>;
}

interface CreatesMany<T, R = void> {
  createMany(data: T[]): Promise<R>;
}

interface Reads<R> {
  read(id: string, key?: string): Promise<R>;
}

interface Updates<T, R = void> {
  update(data: T): Promise<R>;
}

interface Upserts<T, R = void> {
  upsert(data: T): Promise<R>;
}

interface Deletes {
  delete(id: string): Promise<void>;
}

interface DeletesMany<T> {
  deleteMany(predicate: T): Promise<void>;
}

interface Searches<P, R> {
  search(predicate?: P): Promise<R[]>;
}

export interface ConsolidationOrdersRepository<T = ConsolidationOrder>
  extends
    Searches<OrdersSearchPredicate, T>,
    Creates<T, T>,
    CreatesMany<T>,
    Reads<T>,
    Deletes,
    Updates<T, T>,
    Releasable {
  count: (keyRoot: string) => Promise<number>;
  updateManyByQuery: <U>(query: Query<U>, update: object) => Promise<UpdateResult>;
  findByCaseId(caseId: string): Promise<ConsolidationOrder[]>;
  findConsolidationOrdersMissingTaskDate(
    lastId: string | null,
    limit: number,
  ): Promise<Array<ConsolidationOrder & { _id: string }>>;
  updateConsolidationOrderTaskDate(mongoId: string, taskDate: string): Promise<void>;
}

export interface UserSessionCacheRepository<T = CamsSession>
  extends Reads<T>, Upserts<T, T>, Releasable {
  deleteByUserId(userId: string): Promise<void>;
}

export interface CaseAssignmentRepository<T = CaseAssignment>
  extends Creates<T, string>, Updates<CaseAssignment, string>, Releasable {
  getAssignmentsForCases(caseIds: string[]): Promise<Map<string, CaseAssignment[]>>;
  findAssignmentsByAssignee(userId: string): Promise<CaseAssignment[]>;
  getAllActiveAssignments(): Promise<CaseAssignment[]>;
  findByCaseId(caseId: string): Promise<CaseAssignment[]>;
  delete(id: string): Promise<void>;
}

export interface CaseNotesRepository<T = CaseNote>
  extends Creates<T, T>, Updates<Partial<T>>, Reads<T> {
  getNotesByCaseId(caseId: string): Promise<CaseNote[]>;
  archiveCaseNote(archiveNote: Partial<CaseNote>): Promise<UpdateResult>;
}

export interface TrusteeNotesRepository<T = TrusteeNote>
  extends Creates<T, T>, Updates<Partial<T>>, Reads<T>, Releasable {
  getNotesSince(isoDate: string): Promise<TrusteeNote[]>;
  getNotesByTrusteeId(trusteeId: string): Promise<TrusteeNote[]>;
  archiveTrusteeNote(archiveNote: Partial<TrusteeNote>): Promise<UpdateResult>;
}

export interface OrdersRepository<T = Order>
  extends
    Searches<OrdersSearchPredicate, T>,
    Creates<T, T>,
    CreatesMany<T, T[]>,
    Reads<T>,
    Updates<TransferOrderAction>,
    Deletes,
    Releasable {
  findByCaseId(caseId: string): Promise<Order[]>;
  findTransferOrdersMissingTaskDate(
    lastId: string | null,
    limit: number,
  ): Promise<Array<TransferOrder & { _id: string }>>;
  updateTransferOrderTaskDate(mongoId: string, taskDate: string): Promise<void>;
  updateManyByQuery: <U>(query: Query<U>, update: object) => Promise<UpdateResult>;
}

export interface ArchivedCasesRepository extends Releasable {
  archiveDocument<T>(document: T, originalCollection: string, caseId: string): Promise<void>;
}

export interface RuntimeStateRepository<T extends RuntimeState = RuntimeState>
  extends Reads<T>, Upserts<T, T>, Deletes {
  atomicDecrement(
    documentType: RuntimeStateDocumentType,
    field: keyof T & string,
    initialValue: number,
  ): Promise<number>;
  atomicIncrement(
    documentType: RuntimeStateDocumentType,
    field: keyof T & string,
    amount?: number,
  ): Promise<number>;
  /**
   * Atomically sets a single field (dotted-path notation supported, e.g. 'someMap.someKey') via
   * Mongo $set, upserting the document if it doesn't exist yet. Safe for writers that only touch
   * distinct fields of the same document (e.g. sync-acms-professional-ids.ts's per-group bookmark
   * map, where each group only ever sets its own group key).
   */
  setField(documentType: RuntimeStateDocumentType, path: string, value: unknown): Promise<void>;
}

export interface CaseDocketGateway {
  getCaseDocket(context: ApplicationContext, caseId: string): Promise<CaseDocket>;
}

export interface OrdersGateway {
  getOrderSync(context: ApplicationContext, txId: string): Promise<RawOrderSync>;
}

export type AcmsCaseAppointmentRawRecord = {
  id: number;
  CASE_DIV: number;
  CASE_YEAR: number;
  CASE_NUMBER: number;
  GROUP_DESIGNATOR: string;
  PROF_CODE: number;
  APPT_DATE: number;
  DISP_DATE: number | null;
  // Case metadata from CMMDB/CMMKE joins
  CASE_FILED_DATE: number | null;
  CURR_CASE_CHAPT: string | null;
  CLOSED_BY_COURT_DATE: number | null;
  CLOSED_BY_UST_DATE: number | null;
  REOPENED_DATE: number | null;
  // Region/change-date columns from CMMAP, used for the per-region ACMS source
  REGION_CODE: string;
  CDB_UPDATE_DATE: number;
  // Trustee name/contact fields from the CMMPR join. No email column exists on CMMPR
  // (confirmed against acms-schema) -- legacy.email stays undefined for ACMS.
  PROF_FIRST_NAME: string;
  PROF_LAST_NAME: string;
  PROF_MI: string;
  PROF_ADDRESS1: string;
  PROF_ADDRESS2: string;
  PROF_CITY: string;
  PROF_STATE: string;
  PROF_ZIP: number;
  PROF_COMMERCIAL_PHONE_NBR: number;
};

/**
 * A single ACMS trustee professional record from CMMPR, keyed on the compound
 * `(GROUP_DESIGNATOR, UST_PROF_CODE)` professional ID and carrying the name/state
 * fields needed to match the record back to a CAMS trustee. Used by the
 * inverse (ACMS → CAMS) professional-ID backfill in migrate-trustees.ts.
 */
export type AcmsTrusteeProfessionalRecord = {
  acmsProfessionalId: string;
  firstName: string;
  lastName: string;
  state: string;
};

/**
 * A single ACMS trustee professional record from CMMPR carrying the full
 * demographic field set needed to build a fingerprint/variant comparable to a
 * DXTR-sourced trustee record (see `buildAcmsVariant` in
 * `acms-trustee-variant.helpers.ts`). Used by sync-acms-professional-ids.ts.
 */
export type AcmsTrusteeProfessionalDetailRecord = {
  acmsProfessionalId: string;
  firstName: string;
  lastName: string;
  middleInitial?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  /** Raw NUMERIC(9,0) PROF_ZIP value — see formatAcmsZip for the zero-padded/hyphenated shape. */
  zip?: number;
  phone?: string;
  fax?: string;
  /**
   * The raw numeric UST_PROF_CODE cursor value for this record, used to
   * advance the per-GROUP_DESIGNATOR sync bookmark. Not part of the
   * fingerprint/variant input.
   */
  ustProfCode: number;
};

/**
 * A distinct division+chapter combination an ACMS professional currently holds an active
 * (undisposed) CMMAP appointment in — used to gate whether an unmatched professional ID is
 * urgent enough to record for review right now.
 */
export type AcmsActiveAppointment = {
  division: string;
  chapter: string;
};

export function formatCaseId(div: number, year: number, num: number): string {
  return `${String(div).padStart(3, '0')}-${String(year).padStart(2, '0')}-${String(num).padStart(5, '0')}`;
}

export function formatAcmsProfessionalId(group: string, code: number): string {
  return `${group.trim()}-${String(code).padStart(5, '0')}`;
}

export interface AcmsGateway {
  getLeadCaseIds(context: ApplicationContext, predicateAndPage: AcmsPredicate): Promise<string[]>;
  getConsolidationDetails(
    context: ApplicationContext,
    leadCaseId: string,
  ): Promise<AcmsConsolidation>;
  loadMigrationTable(context: ApplicationContext): Promise<void>;
  getMigrationCaseIds(context: ApplicationContext, start: number, end: number): Promise<string[]>;
  emptyMigrationTable(context: ApplicationContext): Promise<void>;
  getMigrationCaseCount(context: ApplicationContext): Promise<number>;
  getDeletedCaseIds(
    context: ApplicationContext,
    lastChangeDate: string,
  ): Promise<{ caseIds: string[]; latestDeletedCaseDate: string }>;
  getTrusteeProfessionalIds(
    context: ApplicationContext,
    firstName: string,
    lastName: string,
    state: string,
  ): Promise<string[]>;
  /**
   * Return the full set of ACMS trustee professional records from CMMPR
   * (PROF_TYPE = 'TR'), independent of ATS, keyed on the compound
   * `(GROUP_DESIGNATOR, UST_PROF_CODE)` professional ID. Drives the inverse
   * (ACMS → CAMS) professional-ID backfill in migrate-trustees.ts.
   */
  getAllTrusteeProfessionalRecords(
    context: ApplicationContext,
  ): Promise<AcmsTrusteeProfessionalRecord[]>;
  /**
   * Return one page of CMMPR trustee professional records (PROF_TYPE = 'TR')
   * for a single GROUP_DESIGNATOR, with full demographic fields for
   * fingerprint/variant matching. Paginated via a UST_PROF_CODE keyset cursor
   * scoped to the group, since UST_PROF_CODE is only monotonically increasing
   * within a group, not globally.
   */
  getTrusteeProfessionalRecordsPage(
    context: ApplicationContext,
    groupDesignator: string,
    lastUstProfCode: number,
    pageSize: number,
  ): Promise<AcmsTrusteeProfessionalDetailRecord[]>;
  /**
   * Return the distinct division+chapter combinations a single ACMS
   * professional currently holds an active (undisposed) CMMAP appointment
   * in. Called only for unlinked outcomes, to decide whether to persist the
   * TrusteeProfessionalId.
   */
  getActiveAppointmentsForProfessional(
    context: ApplicationContext,
    groupDesignator: string,
    ustProfCode: number,
  ): Promise<AcmsActiveAppointment[]>;
  /**
   * One page, after lastId, of the region's CMMAP rows that changed on changeDate (ISO). A row's
   * change date is CDB_UPDATE_DATE, or CDB_CREATE_DATE for a row never updated, whose
   * CDB_UPDATE_DATE is 0.
   */
  getCmmapAppointmentsRaw(
    context: ApplicationContext,
    lastId: number,
    pageSize: number,
    regionId: string,
    changeDate: string,
  ): Promise<AcmsCaseAppointmentRawRecord[]>;
  /**
   * Most recent CMMAP change date (ISO; CDB_UPDATE_DATE, or CDB_CREATE_DATE for a row never
   * updated) for the region, among rows that would actually be
   * returned by getCmmapAppointmentsRaw for that date (same row-inclusion filters), or undefined
   * when the region has no matching rows.
   */
  getLatestCmmapChangeDateForRegion(
    context: ApplicationContext,
    regionId: string,
  ): Promise<string | undefined>;
}

/** A TOD trustee in scope for "in TOD only"; statusMissing when no appointment status is active. */
export type TodOnlyCandidate = { id: number; statusMissing: boolean };

export interface AtsGateway {
  getTrusteesPage(
    context: ApplicationContext,
    lastTrusteeId: number | null,
    pageSize: number,
    importAll?: boolean,
  ): Promise<AtsTrusteeRecord[]>;
  /**
   * Get cleansed appointments for a trustee.
   * Returns both clean appointments (for storage) and failed appointments (for DLQ).
   * Gateway handles ATS data cleansing and transformation internally.
   */
  getTrusteeAppointments(
    context: ApplicationContext,
    trusteeId: number,
  ): Promise<TrusteeAppointmentsResult>;
  /**
   * Read-only: getTrusteeAppointments for many TOD trustees, read in batched queries. Every
   * requested ID has an entry, empty when it has no appointments.
   */
  getTrusteeAppointmentsByIds(
    context: ApplicationContext,
    trusteeIds: number[],
  ): Promise<Map<number, TrusteeAppointmentsResult>>;
  getTrusteeCount(context: ApplicationContext, importAll?: boolean): Promise<number>;
  /** Read-only: the TOD trustee records that exist among the given IDs. */
  getTrusteesByIds(context: ApplicationContext, ids: number[]): Promise<AtsTrusteeRecord[]>;
  /**
   * Read-only: of the given TOD trustee IDs, those the trustee data report lists as "in TOD only"
   * when unlinked: trustees with an active appointment status, and trustees with none whose
   * status is empty on some appointment (statusMissing, for review).
   */
  getTodOnlyCandidates(context: ApplicationContext, ids: number[]): Promise<TodOnlyCandidate[]>;
  testConnection(context: ApplicationContext): Promise<boolean>;
  executeQuery(
    context: ApplicationContext,
    query: string,
    input?: DbTableFieldSpec[],
  ): Promise<QueryResults>;
}

export type CaseHistoryDocumentType = 'AUDIT_ASSIGNMENT' | 'AUDIT_TRANSFER' | 'AUDIT_CONSOLIDATION';

export interface CasesRepository extends Releasable {
  create<T extends { caseId: string; documentType: string }>(data: T): Promise<T>;
  createTransferFrom(reference: TransferFrom): Promise<TransferFrom>;
  createTransferTo(reference: TransferTo): Promise<TransferTo>;
  getTransfers(caseId: string): Promise<Array<TransferFrom | TransferTo>>;
  createConsolidationTo(reference: ConsolidationTo): Promise<ConsolidationTo>;
  createConsolidationFrom(reference: ConsolidationFrom): Promise<ConsolidationFrom>;
  getConsolidation(caseId: string): Promise<Array<ConsolidationTo | ConsolidationFrom>>;
  getCaseHistory(caseId: string): Promise<CaseHistory[]>;
  getAllCaseHistory(documentType: CaseHistoryDocumentType): Promise<CaseHistory[]>;
  createCaseHistory(history: CaseHistory): Promise<void>;
  updateCaseHistory(history: CaseHistory): Promise<void>;
  syncDxtrCase(bCase: SyncedCase): Promise<void>;
  searchCases(
    predicate: CasesSearchPredicate,
  ): Promise<CamsPaginationResponse<ResourceActions<SyncedCase>>>;
  searchCasesWithPhoneticTokens(
    predicate: CasesSearchPredicate,
  ): Promise<CamsPaginationResponse<ResourceActions<SyncedCase>>>;
  getConsolidationMemberCaseIds(predicate: CasesSearchPredicate): Promise<string[]>;
  getSyncedCase(caseId: string): Promise<SyncedCase>;
  getCaseOrMovedCase(caseId: string): Promise<SyncedCase | null>;
  markAsMoved(caseId: string, movedToCaseId: string, movedOn: string): Promise<void>;
  updateManyByQuery: <T>(query: Query<T>, update: object) => Promise<UpdateResult>;
  findByCursor: <T>(
    query: Query<T>,
    options: { limit: number; sortField: keyof T; sortDirection: 'ASCENDING' | 'DESCENDING' },
  ) => Promise<T[]>;
  getCaseIdsRemainingToSync(
    cutoffDate: string,
    lastId: string | null,
    limit: number,
  ): Promise<{ caseId: string; _id: string }[]>;
  findByCaseIdAndType<T extends { caseId: string; documentType: string }>(
    caseId: string,
    documentType: string,
  ): Promise<T[]>;
  findByCaseId(caseId: string): Promise<unknown[]>;
  delete(id: string): Promise<void>;
  findDuplicateSyncedCases(): Promise<
    Array<{ dxtrId: string; courtId: string; caseIds: string[] }>
  >;
  findSyncedCaseByDxtrId(
    dxtrId: string,
    courtId: string,
    excludeCaseId?: string,
  ): Promise<SyncedCase | undefined>;
}

export interface OfficesRepository
  extends Searches<OfficeUserRolesPredicate, OfficeStaff>, Releasable {
  putOrExtendOfficeStaff(officeCode: string, staff: Staff, expires: string): Promise<void>;
  getOfficeAttorneys(officeCode: string): Promise<AttorneyUser[]>;
  putOfficeStaff(officeCode: string, user: CamsUserReference, ttl?: number): Promise<ReplaceResult>;
  findAndDeleteStaff(officeCode: string, id: string): Promise<void>;
}

export interface ListsRepository extends Releasable {
  getBankruptcySoftwareList(): Promise<BankruptcySoftwareList>;
  getBankList(): Promise<BankList>;
  postBank(item: Creatable<BankListItem>): Promise<string>;
  deleteBank(id: string): Promise<void>;
}

export type NotificationSendResult = {
  /** The provider's own message id for this send (e.g. ACS's beginSend() poller result.id). */
  messageId: string;
};

export interface NotificationGateway {
  send(notification: Notification): Promise<NotificationSendResult>;
}

export type DomainVerificationResult = 'valid' | 'not-found' | 'indeterminate';

export interface DomainVerificationGateway {
  /** Checks whether a domain appears able to accept email (MX, falling back to A/AAAA). */
  verifyMailDomain(domain: string): Promise<DomainVerificationResult>;
}

export interface NotificationRoutingRepository extends Releasable {
  /** Returns every recipient whose covers array contains any of the given keys, in one query. */
  findRecipientsByRoutingKeys(keys: string[]): Promise<NotificationRecipient[]>;
  /** Returns all routing records. */
  getAll(): Promise<NotificationRoutingRecord[]>;
  /** Updates the recipientAddresses for a routing record by id. */
  updateRoutingRecord(
    id: string,
    input: NotificationRoutingUpdateInput,
  ): Promise<NotificationRoutingRecord>;
  /** Records an audit entry for a routing record change. */
  createRoutingAuditRecord(record: Creatable<NotificationRoutingAuditHistory>): Promise<void>;
}

export type EmailNotificationArchiveRecord = {
  /** ACS's own message id (EmailClient.beginSend()'s poller result.id), the correlation key. */
  messageId: string;
  /** The specific recipient address this messageId was sent to. */
  recipientAddress: string;
  /** The changeSet used to compile the original email; re-running compileTrusteeChangeTemplate against it reproduces the same subject/html/text. */
  changeSet: TrusteeChangeSet;
};

export interface EmailNotificationArchiveRepository extends Releasable {
  /** Persists a record of a sent notification, keyed by ACS messageId, for later bounce reconstruction. */
  archiveSentEmail(record: EmailNotificationArchiveRecord): Promise<void>;
  /** Returns the record for a given ACS messageId, or null if not found (e.g. already TTL-expired). */
  readArchivedEmail(messageId: string): Promise<EmailNotificationArchiveRecord | null>;
}

/** Stores trustee data report runs and their difference rows; never touches trustee data. */
export interface TrusteeDataReportRepository extends Releasable {
  upsertRun(run: TrusteeDataReportRun): Promise<void>;
  readRun(runId: string): Promise<TrusteeDataReportRun | null>;
  readLatestCompletedRun(): Promise<TrusteeDataReportRun | null>;
  readLatestFailedRun(): Promise<TrusteeDataReportRun | null>;
  listCompletedRunIds(): Promise<string[]>;
  /** Replaces one page's difference rows and counts; safe to repeat when a page is retried. */
  replacePageResults(
    runId: string,
    pageKey: string,
    differences: TrusteeDataDifference[],
    summary: TrusteeDataReportSummary,
  ): Promise<void>;
  readPageSummaries(runId: string): Promise<StoredTrusteeDataReportSummary[]>;
  /** One page of a run's difference rows in a category, sorted by trustee name. */
  readDifferences(
    runId: string,
    category: TrusteeDataDifferenceCategory,
    page: { offset: number; limit: number },
  ): Promise<{ rows: TrusteeDataDifference[]; totalCount: number }>;
  /** Deletes the run's difference rows and page counts, keeping the run document. */
  deleteRunResults(runId: string): Promise<void>;
  /** Deletes the run document and all of its results. */
  deleteRun(runId: string): Promise<void>;
}

export type BounceLogRow = {
  /** ISO 8601 (UTC) timestamp of the underlying resource log row. */
  timeGenerated: string;
  /** ACS's CorrelationId column -- populated with the messageId returned by the original send. */
  messageId: string;
  /** ACS's DeliveryStatus column, e.g. 'Bounced', 'Failed', 'Suppressed'. */
  deliveryStatus: string;
};

export interface EmailBounceQueryGateway {
  /** Returns bounce rows with timeGenerated strictly after `since`, ascending by timeGenerated. */
  queryBounces(workspaceId: string, since: string): Promise<BounceLogRow[]>;
}

/** One trustee change notification as its final log line recorded it. */
export type TrusteeNotificationLogRecord = {
  trusteeId: string;
  /** ISO 8601 (UTC) time of the log line. */
  loggedAt: string;
  /** Addresses an email was sent to; 0 when no mailing list resolved. */
  attempted: number;
  failed: number;
};

/** Reads trustee change notification evidence from the dataflows app's logs. */
export interface TrusteeNotificationLogGateway {
  /** The time of the earliest app log record the workspace holds since `since`, if any. */
  findEarliestRecordTime(workspaceId: string, since: string): Promise<string | undefined>;
  /** The notification records for these trustees logged at or after `since`. */
  findNotificationRecords(
    workspaceId: string,
    trusteeIds: string[],
    since: string,
  ): Promise<TrusteeNotificationLogRecord[]>;
}

export interface BanksRepository extends Releasable {
  getBanks(): Promise<BankProfile[]>;
  getBank(id: string): Promise<BankProfile>;
  findBankByName(normalizedName: string): Promise<BankProfile | null>;
  createBank(bank: Creatable<BankProfile>): Promise<BankProfile>;
  updateBank(id: string, bank: BankProfile): Promise<BankProfile>;
  createBankAuditRecord(history: Creatable<BankAuditHistory>): Promise<void>;
  getBankHistory(bankId: string): Promise<BankAuditHistory[]>;
}

export interface BankruptcySoftwareRepository extends Releasable {
  getSoftwareList(): Promise<BankruptcySoftwareProfile[]>;
  findSoftwareById(id: string): Promise<BankruptcySoftwareProfile>;
  findSoftwareByBankId(bankId: string): Promise<BankruptcySoftwareProfile[]>;
  createSoftware(
    software: Creatable<BankruptcySoftwareProfile>,
  ): Promise<BankruptcySoftwareProfile>;
  updateSoftware(id: string, update: BankruptcySoftwareProfile): Promise<BankruptcySoftwareProfile>;
  createSoftwareAuditRecord(history: Creatable<BankruptcySoftwareAuditHistory>): Promise<void>;
  getSoftwareHistory(softwareId: string): Promise<BankruptcySoftwareAuditHistory[]>;
}

export interface UsersRepository extends Releasable {
  getPrivilegedIdentityUser(id: string, includeExpired?: boolean): Promise<PrivilegedIdentityUser>;
  /** Every elevation that expires after `asOf` (an ISO date-time), across all users. */
  findActivePrivilegedIdentityUsers(asOf: string): Promise<PrivilegedIdentityUser[]>;
  putPrivilegedIdentityUser(
    privilegedIdentityUser: PrivilegedIdentityUser,
    updatedBy: CamsUserReference,
  ): Promise<ReplaceResult>;
  deletePrivilegedIdentityUser(id: string): Promise<void>;
}

export interface OfficeAssigneesRepository
  extends
    Creates<OfficeAssignee>,
    DeletesMany<OfficeAssigneePredicate>,
    Searches<OfficeAssigneePredicate, OfficeAssignee>,
    Releasable {
  getDistinctAssigneesByOffice: (officeCode: string) => Promise<CamsUserReference[]>;
  updateManyByQuery: <T>(query: Query<T>, update: object) => Promise<UpdateResult>;
}

export interface TrusteesRepository extends Reads<Trustee>, Releasable {
  createTrustee(input: TrusteeInput, userRef: CamsUserReference): Promise<Trustee>;
  createTrusteeHistory(history: Creatable<TrusteeHistory>): Promise<void>;
  listTrusteeHistory(trusteeId: string): Promise<TrusteeHistory[]>;
  /** One read of the given kinds of history for many trustees, in no particular order. */
  listTrusteeHistoryForTrustees(
    trusteeIds: string[],
    documentTypes: TrusteeHistory['documentType'][],
  ): Promise<TrusteeHistory[]>;
  /**
   * Zoom, public contact and name history for all trustees with start <= updatedOn < end
   * (ISO UTC), in no particular order.
   */
  listDigestHistoryBetween(start: string, end: string): Promise<TrusteeDigestHistory[]>;
  listTrustees(): Promise<Trustee[]>;
  findTrusteeByLegacyTruId(truId: string): Promise<Trustee | null>;
  /** Returns every trustee whose legacy truIds contain any of the given TOD trustee IDs. */
  findTrusteesByLegacyTruIds(truIds: string[]): Promise<Trustee[]>;
  findTrusteesByName(name: string): Promise<Trustee[]>;
  findTrusteesByIds(trusteeIds: string[]): Promise<Trustee[]>;
  searchTrusteesByName(name: string): Promise<Trustee[]>;
  searchTrusteesByPhoneticTokens(tokens: string[]): Promise<Trustee[]>;
  searchTrusteesByNameScored(name: string): Promise<Trustee[]>;
  findTrusteeByNameAndState(
    firstName: string,
    lastName: string,
    state: string,
  ): Promise<Trustee | null>;
  updateTrustee(
    id: string,
    input: Partial<TrusteeInput>,
    userRef: CamsUserReference,
  ): Promise<Trustee>;
  getTrusteeOversightAssignments(trusteeId: string): Promise<TrusteeOversightAssignment[]>;
  createTrusteeOversightAssignment(
    assignment: Omit<TrusteeOversightAssignment, keyof Auditable | keyof Identifiable>,
  ): Promise<TrusteeOversightAssignment>;
  updateTrusteeOversightAssignment(
    id: string,
    updates: Partial<TrusteeOversightAssignment>,
  ): Promise<TrusteeOversightAssignment>;
  findTrusteesBySoftware(
    softwareId: string,
    limit: number,
    offset: number,
  ): Promise<CamsPaginationResponse<TrusteeSummary>>;
  findTrusteesByBank(
    bankId: string,
    limit: number,
    offset: number,
  ): Promise<CamsPaginationResponse<TrusteeSummary>>;
  findTrusteesByBankAndSoftware(
    softwareId: string,
    bankId: string,
    limit: number,
    offset: number,
  ): Promise<CamsPaginationResponse<TrusteeSummary>>;
  countTrusteesByBankAndSoftware(softwareId: string, bankId: string): Promise<number>;
  setPhoneticTokens(trusteeId: string, tokens: string[]): Promise<void>;
  setZoomInfo(trusteeId: string, zoomInfo: ZoomInfo): Promise<void>;
  deleteAll(): Promise<number>;
}

export type TrusteeDueDateMetricsAggregation = {
  totalChapter7Appointments: number;
  completeCount: number;
  partialCount: number;
  noneCount: number;
  tprReviewPeriodCount: number;
  pastFieldExamCount: number;
  pastAuditCount: number;
  tirReviewPeriodCount: number;
  tprDueDateCount: number;
  upcomingExamOrAuditYearCount: number;
  lastAuditFiscalYearCount: number;
  tirFrequencyCount: number;
  tirSubmissionCount: number;
  tirReviewDueDateCount: number;
};

/** A placeholder row (isSurrogate) with its storage type: placed, or parked (case not in CAMS). */
export type SurrogateAppointment = CaseAppointment & { documentType: CaseAppointmentDocumentType };

/** A parked row (CASE_APPOINTMENT_UNATTACHED) with the trustee partition's _id, for cursor paging. */
export type ParkedAppointment = CaseAppointment & { _id: string };

export interface TrusteeCaseAppointmentsRepository extends Releasable {
  getByCaseId(caseId: string): Promise<CaseAppointment[]>;
  getActiveByCaseId(caseId: string): Promise<CaseAppointment | null>;
  getCasesForTrustee(
    trusteeId: string,
    predicate: TrusteeCasesSearchPredicate,
  ): Promise<CamsPaginationResponse<TrusteeCaseListItem>>;
  getDistinctDivisionsForTrustee(trusteeId: string): Promise<string[]>;
  /**
   * Writes the appointment by its natural key (documentType, caseId, trusteeId, assignedOn);
   * documentType defaults to CASE_APPOINTMENT. Dates already recorded on the stored row --
   * unassignedOn, closedDate, reopenedDate -- are never cleared: an input without one keeps the
   * stored value, and caseStatus is derived from the merged dates. options.fallbackUnassignedOn
   * applies only when neither the input nor the stored row has an unassignedOn. To change a
   * recorded disposition, use updateCaseAppointment.
   */
  upsert(
    appointment: CaseAppointmentInput,
    documentType?: CaseAppointmentDocumentType,
    options?: CaseAppointmentUpsertOptions,
  ): Promise<CaseAppointment>;
  updateCaseAppointment(appointment: CaseAppointment): Promise<CaseAppointment>;
  /**
   * Atomically sets checks.matchedTrusteeAppointment, updatedOn and updatedBy on a case's
   * appointment in both partitions, only while it is still assigned (no unassignedOn) to
   * `appointment.trusteeId` on the given court, division and chapter, with checks present. Never
   * replaces the document. Idempotent. Returns whether the case partition matched.
   */
  markTrusteeAppointmentMatched(
    caseId: string,
    appointment: { trusteeId: string; courtId: string; courtDivisionCode: string; chapter: string },
    user: CamsUserReference,
  ): Promise<boolean>;
  delete(appointment: Pick<CaseAppointment, 'id' | 'caseId' | 'trusteeId'>): Promise<void>;
  /**
   * Deletes appointment rows (placed and parked) in both partitions; returns the case-partition
   * count. Each filter field narrows the delete; an empty filter deletes every row.
   */
  deleteCaseAppointments(filter: CaseAppointmentDeleteFilter): Promise<number>;
  findActiveMissingAppointedDate(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>>;
  findClosedAppointments(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>>;
  findSentinelAppointments(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>>;
  getAllCaseAppointments(
    lastId: string | null,
    limit: number,
  ): Promise<Array<CaseAppointment & { _id: string }>>;
  updateCaseFields(caseId: string, fields: CaseDenormalizedFields): Promise<void>;
  getActiveByTrusteeIdFromTrusteePartition(trusteeId: string): Promise<Array<CaseAppointment>>;
  /** Placeholders of both document types (placed and parked) for the fingerprint. */
  getSurrogatesByFingerprint(fingerprint: string): Promise<Array<SurrogateAppointment>>;
  getSurrogatesByFingerprints(fingerprints: string[]): Promise<Array<SurrogateAppointment>>;
  /** Parked rows with dateFiled >= dateFiledFrom, _id > lastId, sorted by _id (trustee partition). */
  findParkedFiledOnOrAfter(
    dateFiledFrom: string,
    lastId: string | null,
    limit: number,
  ): Promise<Array<ParkedAppointment>>;
  /** Count of parked rows with dateFiled equal to the given date (trustee partition). */
  countParkedFiledOn(dateFiled: string): Promise<number>;
  existsInTrusteePartition(caseId: string, trusteeId: string, assignedOn: string): Promise<boolean>;
  findStrandedActiveInTrusteePartition(caseId: string): Promise<CaseAppointment[]>;
  replaceOneInTrusteePartition(
    query: { caseId: string; trusteeId: string; assignedOn: string },
    document: CaseAppointment & { documentType: 'CASE_APPOINTMENT' },
  ): Promise<void>;
  replaceOneInCasePartition(
    query: { caseId: string; trusteeId: string; assignedOn: string },
    document: CaseAppointment & { documentType: 'CASE_APPOINTMENT' },
  ): Promise<void>;
  // Sources candidates exclusively from the trustee partition (trustee-case-appointments),
  // the only one of the two collections with an index supporting chapter filtering —
  // the case partition (case-trustee-appointments) has no chapter index and times out
  // under a direct filter scan at production data volumes. Each matched trustee-partition
  // document is joined (server-side, via $lookup on caseId + an in-pipeline filter on
  // trusteeId/assignedOn) to its case-partition counterpart. caseApptId is null when no
  // case-partition counterpart exists (partition-parity drift) — applyChapterFix repairs
  // this by creating the missing document rather than skipping it.
  findAppointmentIdPairsByChapter(
    matchChapter: string,
    limit: number,
  ): Promise<Array<{ trusteeApptId: string; caseApptId: string | null }>>;
  applyChapterFix(
    idPairs: Array<{ trusteeApptId: string; caseApptId: string | null }>,
    operation: 'rename' | 'delete',
    matchChapter: string,
    setChapter?: string,
  ): Promise<{ modifiedCount: number }>;
}

export interface TrusteeAppointmentsRepository extends Releasable {
  read(trusteeId: string, appointmentId: string): Promise<TrusteeAppointment>;
  getTrusteeAppointments(trusteeId: string): Promise<TrusteeAppointment[]>;
  getAppointmentsByTrusteeIds(trusteeIds: string[]): Promise<TrusteeAppointment[]>;
  getTrusteeIdsByStatuses(statuses: AppointmentStatus[]): Promise<string[]>;
  createAppointment(
    trusteeId: string,
    appointmentInput: TrusteeAppointmentInput,
    userRef: CamsUserReference,
  ): Promise<TrusteeAppointment>;
  updateAppointment(
    trusteeId: string,
    appointmentId: string,
    appointmentInput: TrusteeAppointmentInput,
    userRef: CamsUserReference,
  ): Promise<TrusteeAppointment>;
  findByCursor<T>(
    query: Query<T>,
    options: { limit: number; sortField: keyof T; sortDirection: 'ASCENDING' | 'DESCENDING' },
  ): Promise<T[]>;
  getChapter7DueDateMetricsAggregation(): Promise<TrusteeDueDateMetricsAggregation>;
  delete(id: string): Promise<void>;
  deleteAll(): Promise<number>;
}

export interface TrusteeStaffRepository extends Releasable {
  readStaffMember(trusteeId: string, staffId: string): Promise<TrusteeStaff>;
  getTrusteeStaff(trusteeId: string): Promise<TrusteeStaff[]>;
  createStaffMember(
    trusteeId: string,
    input: TrusteeStaffInput,
    user: CamsUserReference,
  ): Promise<TrusteeStaff>;
  updateStaffMember(
    trusteeId: string,
    staffId: string,
    input: TrusteeStaffInput,
    user: CamsUserReference,
  ): Promise<TrusteeStaff>;
  deleteStaffMember(trusteeId: string, staffId: string): Promise<void>;
}

export type RuntimeStateDocumentType =
  | 'ORDERS_SYNC_STATE'
  | 'OFFICE_STAFF_SYNC_STATE'
  | 'CASES_SYNC_STATE'
  | 'PHONETIC_BACKFILL_STATE'
  | 'CASE_APPOINTMENT_DATE_BACKFILL_STATE'
  | 'TRUSTEE_MIGRATION_STATE'
  | 'TRUSTEE_NOTES_METRICS_STATE'
  | 'DELETED_CASES_SYNC_STATE'
  | 'ZOOM_CSV_IMPORT_STATE'
  | 'PROFESSIONAL_ID_COUNTER'
  | 'ACMS_PROFESSIONAL_ID_SYNC_STATE'
  | 'ACS_BOUNCE_POLL_STATE'
  | 'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE'
  | 'TRUSTEE_APPOINTMENT_SYNC_RUN'
  | 'TRUSTEE_DATA_REPORT_RUN'
  | 'DAILY_ZOOM_DIGEST_STATE'
  | 'DATAFLOW_FAILURE_NOTICE_LAST_FAILURE'
  | 'SYSTEM_CONFIG';

export type RuntimeState = {
  id?: string;
  documentType: RuntimeStateDocumentType;
};

export type OrderSyncState = RuntimeState & {
  documentType: 'ORDERS_SYNC_STATE';
  txId: string;
};

// Legacy sync state shape (pre-dual-sync-date)
export type LegacyCasesSyncState = RuntimeState & {
  documentType: 'CASES_SYNC_STATE';
  lastSyncDate: string;
};

// Current sync state shape with dual sync dates
export type CasesSyncState = RuntimeState & {
  documentType: 'CASES_SYNC_STATE';
  lastCasesSyncDate: string;
  lastTransactionsSyncDate: string;
};

export type OfficeStaffSyncState = RuntimeState & {
  documentType: 'OFFICE_STAFF_SYNC_STATE';
  userGroups: CamsUserGroup[];
  users: CamsUserReference[];
  officesWithUsers: UstpOfficeDetails[];
};

export type PhoneticBackfillState = RuntimeState & {
  documentType: 'PHONETIC_BACKFILL_STATE';
  lastId: string | null;
  processedCount: number;
  startedAt: string;
  lastUpdatedAt: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
};

export type CaseAppointmentDateBackfillState = RuntimeState & {
  documentType: 'CASE_APPOINTMENT_DATE_BACKFILL_STATE';
  lastId: string | null;
  processedCount: number;
  startedAt: string;
  lastUpdatedAt: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
};

/**
 * ACMS reserves UST_PROF_CODE / PROF_CODE >= 98000 for sentinel/dummy trustees (known values 98000
 * and 99999). The ACMS gateway queries exclude that range, and the professional-id sync never
 * persists or resumes from a bookmark inside it; both must use this one cutoff.
 */
export const ACMS_RESERVED_PROF_CODE_FLOOR = 98000;

/**
 * Sync cursor for sync-acms-professional-ids.ts. UST_PROF_CODE is only monotonically
 * increasing WITHIN a GROUP_DESIGNATOR, never globally, so the bookmark is a per-group map
 * rather than a single value. Each group's bookmark is written with RuntimeStateRepository.setField.
 */
export type AcmsProfessionalIdSyncState = RuntimeState & {
  documentType: 'ACMS_PROFESSIONAL_ID_SYNC_STATE';
  lastUstProfCodeByGroup: Record<string, number>;
};

/**
 * The one sync run (a kickoff plus every lane and continuation it spawns) that may work. The lock
 * has no expiry: it is deleted when the last lane finishes cleanly, or by an operator after a run
 * that died. While it exists, any start with a different runId skips.
 */
export type TrusteeAppointmentSyncRunState = RuntimeState & {
  documentType: 'TRUSTEE_APPOINTMENT_SYNC_RUN';
  runId: string;
  startedAt: string;
  /** Lanes that have not yet finished cleanly; the lane that brings this to 0 deletes the lock. */
  lanesRemaining: number;
};

/** Lock held by the trustee data report run in progress; only one report runs at a time. */
export type TrusteeDataReportRunState = RuntimeState & {
  documentType: 'TRUSTEE_DATA_REPORT_RUN';
  runId: string;
  startedAt: string;
};

/**
 * A region id as the region sync state keys it: two digits. The DXTR offices gateway strips the
 * zero padding (e.g. "02" -> "2"), which would otherwise fork a region's bookmark.
 */
export function toRegionId(regionId: string): string {
  return regionId.padStart(2, '0');
}

/** The setField path of a region's bookmark in TrusteeAppointmentRegionSyncState. */
export function regionBookmarkPath(regionId: string): string {
  return `region.${regionId}.lastSyncDate`;
}

export type CaseAppointmentUpsertOptions = {
  /** A derived close date, used only when neither the input nor the stored row has one. */
  fallbackUnassignedOn?: string;
};

export type CaseAppointmentDeleteFilter = {
  /** Only cases in these divisions (a caseId's leading code). An empty list deletes nothing. */
  divisionCodes?: string[];
  /** Only appointments with assignedOn on or after this ISO date. */
  from?: string;
  /** Only appointments with assignedOn on or before this ISO date. */
  to?: string;
};

/**
 * Per-region bookmark + appointment source for the daily ACMS/DXTR trustee-appointment sync
 * (the per-region driver). One document, one key per region, each written
 * independently with RuntimeStateRepository.setField's dotted path (e.g.
 * "region.02.lastSyncDate", "region.02.source") -- the same per-key-map precedent as
 * AcmsProfessionalIdSyncState above.
 *
 * source is absent for a region still on ACMS (the default); a SuperUser's one-way switch to DXTR
 * sets it via createAuditRecord, and the server rejects switching a region back.
 */
export type TrusteeAppointmentRegionSyncState = RuntimeState & {
  documentType: 'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE';
  region: Record<
    string,
    {
      /** Latest fully-processed change date (ISO) for this region; a partly-loaded day never counts. */
      lastSyncDate?: string;
      source?: {
        system: 'DXTR';
        updatedOn: string;
        updatedBy: CamsUserReference;
      };
    }
  >;
};

export type TrusteeNotesMetricsState = RuntimeState & {
  documentType: 'TRUSTEE_NOTES_METRICS_STATE';
  lastSyncDate: string;
};

export type DeletedCasesSyncState = RuntimeState & {
  documentType: 'DELETED_CASES_SYNC_STATE';
  lastChangeDate: string;
};

export type AcsBouncePollState = RuntimeState & {
  documentType: 'ACS_BOUNCE_POLL_STATE';
  /** ISO 8601 timestamp of the latest TimeGenerated value observed across all bounce rows processed so far. */
  lastProcessedTimeGenerated: string;
};

export type DailyZoomDigestState = RuntimeState & {
  documentType: 'DAILY_ZOOM_DIGEST_STATE';
  /** YYYY-MM-DD: the last Eastern calendar day whose digest emails were all sent. */
  lastProcessedDay?: string;
  /** Trustee ids already emailed for the Eastern day after lastProcessedDay (the day in progress). */
  sentTrusteeIds?: string[];
};

export type ProfessionalIdCounterState = RuntimeState & {
  documentType: 'PROFESSIONAL_ID_COUNTER';
  lastAssigned: number;
};

export interface DocumentCollectionAdapter<T> {
  find: (
    query: ConditionOrConjunction<T>,
    sort?: SortSpec,
    limit?: number,
    projection?: Projection<T>,
  ) => Promise<T[]>;
  paginate: (pipelineOrQuery: Pipeline | Query) => Promise<CamsPaginationResponse<T>>;
  findOne: (query: ConditionOrConjunction<T>) => Promise<T>;
  getAll: (sort?: SortSpec) => Promise<T[]>;
  replaceOne: (
    query: ConditionOrConjunction<T>,
    item: unknown,
    upsert?: boolean,
  ) => Promise<ReplaceResult>;
  insertOne: (item: T) => Promise<string>;
  insertMany: (items: T[]) => Promise<string[]>;
  deleteOne: (query: ConditionOrConjunction<T>) => Promise<number>;
  deleteMany: (query: ConditionOrConjunction<T>) => Promise<number>;
  countDocuments: (query: ConditionOrConjunction<T>) => Promise<number>;
  updateOne: (query: ConditionOrConjunction<T>, item: unknown) => Promise<UpdateResult>;
  upsertOne: (
    query: ConditionOrConjunction<T>,
    setFields: Partial<T>,
    insertOnlyFields: Partial<T>,
  ) => Promise<void>;
  countAllDocuments: () => Promise<number>;
  bulkReplace: (
    replacements: Array<{ filter: ConditionOrConjunction<T>; replacement: T }>,
    upsert?: boolean,
  ) => Promise<BulkReplaceResult>;
}

export type CamsPaginationResponse<T> = {
  metadata?: { total: number };
  data: T[];
};

export type OfficeAssignee = {
  caseId: string;
  officeCode: string;
  userId: string;
  name: string;
};

export interface ApiToDataflowsGateway {
  queueCaseAssignmentEvent(event: CaseAssignment): Promise<void>;
  queueCaseReload(caseId: string): Promise<void>;
  queueTrusteeVerificationRemap(message: TrusteeVerificationRemapMessage): Promise<void>;
  queueTrusteeChangeNotification(event: TrusteeChangeNotificationEvent): Promise<void>;
  queueTrusteeDataReportStart(message: TrusteeDataReportStartMessage): Promise<void>;
}

export interface ObservabilityTrace {
  invocationId: string;
  instanceId: string;
  startTime: number;
}

export interface TraceCompletion {
  success: boolean;
  properties: Record<string, string>;
  measurements: Record<string, number>;
  error?: string;
}

export interface ObservabilityGateway {
  startTrace(invocationId: string): ObservabilityTrace;
  completeTrace(
    trace: ObservabilityTrace,
    eventName: string,
    completion: TraceCompletion,
    metrics?: { name: string; value: number }[],
    logger?: LoggerImpl,
  ): void;
}

export interface TrusteeUpcomingKeyDatesRepository
  extends Reads<TrusteeUpcomingKeyDates | null>, Upserts<TrusteeUpcomingKeyDates>, Releasable {
  getByAppointmentId(appointmentId: string): Promise<TrusteeUpcomingKeyDates | null>;
  createHistory(history: Creatable<TrusteeUpcomingKeyDatesHistory>): Promise<void>;
}

export interface TrusteeMatchVerificationRepository extends Releasable {
  getVerification(caseId: string): Promise<TrusteeMatchVerification | null>;
  findByFingerprint(fingerprint: string): Promise<TrusteeMatchVerification[]>;
  findById(id: string): Promise<TrusteeMatchVerification>;
  upsertVerification(doc: TrusteeMatchVerification): Promise<void>;
  search(predicate: { status?: OrderStatus[] }): Promise<TrusteeMatchVerificationSearchResult[]>;
  update(id: string, updates: Partial<TrusteeMatchVerification>): Promise<TrusteeMatchVerification>;
  /**
   * Applies `updates` only if the stored document with `id` is still 'pending'. Resolves false
   * when no pending document matched, which is how a concurrent approval that already won the
   * transition is detected.
   */
  updateIfPending(id: string, updates: Partial<TrusteeMatchVerification>): Promise<boolean>;
  findVerificationsMissingTaskDate(
    lastId: string | null,
    limit: number,
  ): Promise<Array<TrusteeMatchVerification & { _id: string }>>;
  updateVerificationTaskDate(mongoId: string, taskDate: string): Promise<void>;
  updateManyByQuery: <U>(query: Query<U>, update: object) => Promise<UpdateResult>;
}

export interface TrusteeAppointmentVerificationRepository extends Releasable {
  /**
   * Opens the appointment task for `key`, or joins `caseId` to it if one already exists, in one
   * atomic upsert. Adding a case that is already in the task is a no-op for caseIds; `reason`
   * and the updated audit fields are overwritten on every call. If the tuple's task is no longer
   * pending (resolved), it is first reopened with caseIds reset to just `caseId`.
   */
  openOrJoin(
    key: AppointmentTaskKey,
    caseId: string,
    reason: AppointmentTaskReason,
    user: CamsUserReference,
  ): Promise<void>;
  /** Appointment tasks with any of the given statuses, unsorted (callers sort for display). */
  search(predicate: { status: OrderStatus[] }): Promise<TrusteeAppointmentVerification[]>;
  /** The single task by its id within a trustee (the shard key), for the detail view. */
  findById(id: string, trusteeId: string): Promise<TrusteeAppointmentVerification>;
  /**
   * Marks the task resolved (status 'approved') only if it is still pending and unchanged since
   * the caller read it (`expectedUpdatedOn`), by id within a trustee (the shard key). Every join
   * bumps updatedOn, so a case that joined after the caller read the task makes this return false
   * and the caller re-reads. A later openOrJoin for the same tuple reopens a resolved task.
   */
  resolve(
    id: string,
    trusteeId: string,
    expectedUpdatedOn: string,
    user: CamsUserReference,
  ): Promise<boolean>;
}

export interface UserGroupsRepository extends Releasable {
  upsertUserGroupsBatch(context: ApplicationContext, userGroups: UserGroup[]): Promise<void>;
  getUserGroupsByNames(context: ApplicationContext, groupNames: string[]): Promise<UserGroup[]>;
}

export interface TrusteeProfessionalIdsRepository extends Releasable {
  /**
   * Writes a TrusteeProfessionalId for any pipeline outcome (linked, no-match, ambiguous,
   * skipped, error, or conflict), keyed by (camsTrusteeId, acmsProfessionalId); the same ACMS id
   * accumulates separate records when its camsTrusteeId (fingerprint or resolved trustee) changes
   * between runs.
   */
  upsertProfessionalId(
    document: Omit<TrusteeProfessionalId, keyof Auditable | keyof Identifiable>,
    user: CamsUserReference,
  ): Promise<TrusteeProfessionalId>;
  /**
   * The following finders only return disposition 'linked'. See hasConflictByAcmsProfessionalId
   * for the one caller that needs to know about a 'conflict'-disposition record instead.
   *
   * All three return TrusteeProfessionalIdSummary: `evidence` is excluded at the query level.
   */
  findAll(): Promise<TrusteeProfessionalIdSummary[]>;
  findByCamsTrusteeId(camsTrusteeId: string): Promise<TrusteeProfessionalIdSummary[]>;
  findByAcmsProfessionalId(acmsProfessionalId: string): Promise<TrusteeProfessionalIdSummary[]>;
  /**
   * Whether this ACMS professional ID has a 'conflict'-disposition record, for a caller
   * (heal-sentinel-case-appointments.ts) that distinguishes "never linked" from "conflict".
   */
  hasConflictByAcmsProfessionalId(acmsProfessionalId: string): Promise<boolean>;
  /**
   * The unresolved ('no-match' or 'ambiguous') records keyed by this fingerprint, one per ACMS id
   * whose source record produced it, with evidence (the caller compares evidence.variant).
   */
  findUnresolvedByFingerprint(fingerprint: string): Promise<TrusteeProfessionalId[]>;
  /** Deletes only the (camsTrusteeId, acmsProfessionalId) record, leaving the trustee's other
   * ACMS id records in place. */
  deleteLink(camsTrusteeId: string, acmsProfessionalId: string): Promise<number>;
  deleteAll(): Promise<number>;
}

export interface TrusteeVariationRepository extends Releasable {
  findByFingerprint(fingerprint: string): Promise<TrusteeVariation[]>;
  createVariation(doc: Creatable<TrusteeVariation>): Promise<TrusteeVariation>;
}

/**
 * A permission matches when its scope is exactly one of the scopes and its role is one of the roles.
 * An absent or empty list is ignored; with neither list, nothing matches.
 */
export type PermissionFilter = { scopes?: PermissionScope[]; roles?: CamsRoleType[] };

export interface UserRoleAssignmentRepository extends Releasable {
  /** Returns null when the user already holds that exact active permission. */
  create(assignment: UserRoleAssignment): Promise<UserRoleAssignment | null>;
  findActiveByUserAndRole(userId: string, role: CamsRoleType): Promise<UserRoleAssignment[]>;
  /**
   * Marks the assignment inactive and frees its activeKey, only if it is still active (a
   * compare-and-set, like TrusteeMatchVerificationRepository.updateIfPending); returns it as
   * stored. Returns null when it was already inactive, e.g. another grant replaced it first.
   */
  deactivate(
    assignment: Pick<UserRoleAssignment, 'userId' | 'id'>,
  ): Promise<UserRoleAssignment | null>;
  /**
   * Restores a deactivated assignment and its activeKey, only if it is still inactive (the reverse
   * of deactivate). Returns null when it was already active again, or when the user holds that
   * permission again under a newer record (its activeKey is taken).
   */
  reactivate(
    assignment: Pick<UserRoleAssignment, 'userId' | 'id' | 'role' | 'regionId' | 'officeCode'>,
  ): Promise<UserRoleAssignment | null>;
  /** How many active assignments for the role exist across all users. */
  countActiveByRole(role: CamsRoleType): Promise<number>;
  findActiveByUserIds(userIds: string[]): Promise<UserRoleAssignment[]>;
  /**
   * Active permissions, across all users, that match the filter. An absent or empty list does not
   * filter; with nothing to filter by, returns [] without querying.
   */
  findActiveByFilter(filter: PermissionFilter): Promise<UserRoleAssignment[]>;
  /** Who holds any of the roles, and where, across all users: active permissions, holding fields only. */
  findActiveByRoles(roles: CamsRoleType[]): Promise<PermissionHolding[]>;
  /**
   * Permissions by id, active or inactive. Each id comes with its userId, the collection's shard
   * key, so the read stays within those users' partitions. An empty input returns [] without
   * querying.
   */
  findByIds(refs: Pick<UserRoleAssignment, 'userId' | 'id'>[]): Promise<UserRoleAssignment[]>;
}

/**
 * Role assignment audit records are append-only: there are no update or delete methods.
 */
export interface RoleAssignmentAuditRepository extends Releasable {
  create(entry: RoleAssignmentAuditEntry): Promise<void>;
  /**
   * Newest first: performedAt descending, then DEACTIVATED before CREATED (so a grant's
   * replacement rows appear above its own CREATED row), then id descending for a stable order.
   * predicate.userIds absent returns every record; present but empty returns an empty page
   * without querying.
   */
  search(
    predicate: RoleAssignmentAuditSearchPredicate,
  ): Promise<CamsPaginationResponse<RoleAssignmentAuditEntry>>;
  /** Distinct userIds of every ROLE_ASSIGNMENT_AUDIT row whose stored userName contains `name`, ignoring case. Used to find a former CAMS user by a name recorded on their own history, since they no longer have a live, current name to match against. */
  findDistinctUserIdsByName(name: string): Promise<string[]>;
}

export type ObjectStorageGateway = {
  readObject(containerName: string, objectName: string): Promise<string | null>;
  writeObject(containerName: string, objectName: string, content: string): Promise<void>;
};

/** Only the identity and insertion time of a failed message. Bodies never leave the gateway. */
export type FailureQueueMessage = {
  messageId: string;
  insertedOn: Date;
};

export type FailureQueueScan = {
  messages: FailureQueueMessage[];
  /** False when the scan stopped at its cap, so some messages were not read. */
  complete: boolean;
};

export type FailureQueueGateway = {
  listQueues(): Promise<string[]>;
  scanQueue(queueName: string, maxMessages: number): Promise<FailureQueueScan>;
};

export type FailureNoticeConfigStatus = DataflowFailureNoticeWebhookStatus;

type FailureNoticeFailure =
  | { sent: false; reason: 'not-configured' | 'invalid-url' }
  | { sent: false; reason: 'network-error'; detail?: string }
  | { sent: false; reason: 'http-refused'; status: number };

export type FailureNoticeSendResult = { sent: true } | FailureNoticeFailure;

export type FailureNoticeGateway = {
  /** Host name only, safe to log. Never includes credentials, path or token. */
  readonly destination: string;
  configStatus(): FailureNoticeConfigStatus;
  send(text: string): Promise<FailureNoticeSendResult>;
};

/**
 * Administrator-set system configuration. A missing document means every setting is at its default.
 */
export type SystemConfigState = RuntimeState & {
  documentType: 'SYSTEM_CONFIG';
  /** Absent means disabled (the default). Setting true turns the failure notice on. */
  dataflowFailureNoticeEnabled?: boolean;
  /** Slack incoming-webhook URL. Absent or empty until an administrator sets it. */
  dataflowFailureNoticeWebhookUrl?: string;
  /** Who last saved the configuration, and when. */
  updatedBy?: CamsUserReference;
  updatedOn?: string;
};

/** The last failed send, kept until a later run sends, has nothing to report, or the webhook changes. */
export type FailureNoticeLastFailureState = RuntimeState & {
  documentType: 'DATAFLOW_FAILURE_NOTICE_LAST_FAILURE';
  failedAt: string;
  kind: DataflowFailureNoticeLastFailureKind;
  reason: string;
};
