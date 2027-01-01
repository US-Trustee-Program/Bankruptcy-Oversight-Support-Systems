import { CamsUserReference } from './users';
import { AppointmentChapterType, AppointmentType } from './trustees';

type TrusteeDataReportRunStatus = 'queued' | 'running' | 'completed' | 'failed';

export const TRUSTEE_PROFILE_FIELDS = [
  'name',
  'companyName',
  'publicAddress',
  'internalAddress',
  'phone',
  'fax',
  'email',
] as const;
export type TrusteeProfileField = (typeof TRUSTEE_PROFILE_FIELDS)[number];

export const TRUSTEE_APPOINTMENT_FIELDS = ['status', 'appointedDate', 'effectiveDate'] as const;
export type TrusteeAppointmentField = (typeof TRUSTEE_APPOINTMENT_FIELDS)[number];

/**
 * Whether the trustee change notification email to the Office of Oversight was sent for the CAMS
 * change behind a difference. 'before-emails': the change came before CAMS sent these emails.
 * 'older-than-records': the change is older than the email records the run could read.
 */
export const TRUSTEE_DATA_EMAIL_OUTCOMES = [
  'sent',
  'failed',
  'no-record',
  'before-emails',
  'older-than-records',
] as const;

/**
 * Labels for CAMS changes that never send a notification email: creating a trustee, and editing a
 * trustee's internal contact. Counted apart from the five outcomes.
 */
const TRUSTEE_DATA_NO_EMAIL_LABELS = [
  'no-email-for-new-trustees',
  'no-email-for-internal-contact-changes',
] as const;

/** Every value a row's emailOutcome can take, in display order. */
export const TRUSTEE_DATA_EMAIL_OUTCOME_VALUES = [
  ...TRUSTEE_DATA_EMAIL_OUTCOMES,
  ...TRUSTEE_DATA_NO_EMAIL_LABELS,
] as const;

export type TrusteeDataEmailOutcome = (typeof TRUSTEE_DATA_EMAIL_OUTCOME_VALUES)[number];

/** How far back the run could read email records, or that it could not read them. */
export type TrusteeDataEmailRecords = { available: true; from: string } | { available: false };

/**
 * Counts only. Must never carry trustee names or contact details.
 */
export type TrusteeDataReportSummary = {
  trusteesCompared: number;
  todOnly: number;
  /** Of todOnly, the trustees listed because their TOD status is empty, for review. */
  todOnlyStatusMissing: number;
  camsOnly: number;
  fieldDifferences: number;
  fieldDifferencesByField: Record<TrusteeProfileField, number>;
  appointmentsTodOnly: number;
  appointmentsCamsOnly: number;
  appointmentFieldDifferences: number;
  appointmentFieldDifferencesByField: Record<TrusteeAppointmentField, number>;
  /** Findings, not differences: CAMS appointments covering only some of their district's divisions. */
  appointmentsDivisionsNarrowed: number;
  /** TOD appointments the original load skipped or could not translate, so not compared. */
  todAppointmentsNotTranslated: number;
  /** Findings, not differences: compared trustees whose linked TOD records hold different values. */
  todRecordsDisagree: number;
  /** Rows a CAMS user changed or created after the load. Counts only rows that have a cause. */
  changedOrCreatedInCams: number;
  /** Rows with a cause that have differed since the original load. */
  differedSinceLoad: number;
  /** Rows by notification email outcome. Rows without an outcome are not counted. */
  emailOutcomes: Record<TrusteeDataEmailOutcome, number>;
};

/** Counts added after the first runs were stored. Older runs have no value for them. */
type CountsAddedLater =
  | 'todOnlyStatusMissing' // 2026-11-20
  | 'appointmentsTodOnly' // Slice 2
  | 'appointmentsCamsOnly'
  | 'appointmentFieldDifferences'
  | 'appointmentFieldDifferencesByField'
  | 'appointmentsDivisionsNarrowed'
  | 'todAppointmentsNotTranslated'
  | 'changedOrCreatedInCams' // Slice 3
  | 'differedSinceLoad'
  | 'emailOutcomes' // Slice 4
  | 'todRecordsDisagree'; // 2026-12-22

/** A summary as stored on a run, which may predate some counts. */
export type StoredTrusteeDataReportSummary = Omit<
  TrusteeDataReportSummary,
  CountsAddedLater | 'fieldDifferencesByField'
> &
  Partial<Pick<TrusteeDataReportSummary, CountsAddedLater>> & {
    /** Fax was added with CAMS-998. */
    fieldDifferencesByField: Omit<Record<TrusteeProfileField, number>, 'fax'> & { fax?: number };
  };

export type TrusteeDataReportRun = {
  runId: string;
  status: TrusteeDataReportRunStatus;
  startedBy: CamsUserReference;
  queuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  failureMessage?: string;
  summary?: StoredTrusteeDataReportSummary;
  /** Set when the run starts. Absent on runs started before Slice 4. */
  emailRecords?: TrusteeDataEmailRecords;
  /**
   * Whether the run compares public Fax numbers. Set when the run starts, so every page of a run
   * does the same. Absent on runs started before CAMS-998, which did not.
   */
  comparesFax?: boolean;
};

export const TRUSTEE_DATA_DIFFERENCE_KINDS = [
  'tod-only',
  'cams-only',
  'field',
  'appointment-tod-only',
  'appointment-cams-only',
  'appointment-field',
  /** A finding, not a difference: the CAMS appointment covers only some of its district's divisions. */
  'appointment-divisions-narrowed',
  /** A TOD appointment the original load skipped or could not translate, so it was not compared. */
  'tod-appointment-not-translated',
  /**
   * A finding, not a difference: a trustee's linked TOD records hold different values for some
   * profile fields. One row per trustee, listing the fields and each record's values.
   */
  'tod-records-disagree',
] as const;
export type TrusteeDataDifferenceKind = (typeof TRUSTEE_DATA_DIFFERENCE_KINDS)[number];

/** Which appointment an appointment row is about. District, chapter and type identify it. */
type TrusteeDataAppointmentIdentity = {
  courtId: string;
  courtName?: string;
  chapter: AppointmentChapterType;
  appointmentType: AppointmentType;
};

/** A TOD appointment row as TOD holds it; status is the raw TOD code. */
type TrusteeDataTodAppointment = {
  district: string;
  state?: string;
  chapter: string;
  status?: string;
};

/**
 * Where a difference came from. 'changed-in-cams' and 'created-in-cams' name the CAMS user and the
 * date of the latest relevant change; 'since-load' means no CAMS user change explains it.
 */
/** One linked TOD record's values for the fields its trustee's records disagree on. */
type TrusteeDataTodRecordValues = {
  todId: string;
  /** A field the record has no value for is left out. */
  values: Partial<Record<TrusteeProfileField, string>>;
};

export type TrusteeDataCause =
  | { type: 'changed-in-cams' | 'created-in-cams'; updatedBy: string; updatedOn: string }
  | { type: 'since-load' };

export type TrusteeDataDifference = {
  kind: TrusteeDataDifferenceKind;
  camsTrusteeId?: string;
  todIds: string[];
  trusteeName: string;
  field?: TrusteeProfileField | TrusteeAppointmentField;
  /** appointment-* kinds only. */
  appointment?: TrusteeDataAppointmentIdentity;
  /** field only: the linked TOD record CAMS was compared with. Absent on rows saved before 2026-12-22. */
  comparedTodId?: string;
  /** tod-records-disagree only: the profile fields the linked TOD records hold different values for. */
  disagreeingFields?: TrusteeProfileField[];
  /** tod-records-disagree only: each linked TOD record's values for those fields, in TOD ID order. */
  todRecords?: TrusteeDataTodRecordValues[];
  camsValue?: string;
  todValue?: string;
  /** tod-only only: listed for review because the trustee's TOD status is empty, not active. */
  todStatusMissing?: boolean;
  /** tod-appointment-not-translated only: the TOD appointment row, raw TOD values. */
  todAppointment?: TrusteeDataTodAppointment;
  /** The CAMS appointment an appointment-* row is about, except appointment-tod-only. */
  camsAppointmentId?: string;
  /** Absent on tod-only, appointment-tod-only and tod-appointment-not-translated, and on rows saved before Slice 3. */
  cause?: TrusteeDataCause;
  /**
   * Rows caused by a CAMS user only. Absent when the outcome needs email records the run could
   * not read, and on rows saved before Slice 4.
   */
  emailOutcome?: TrusteeDataEmailOutcome;
  /** tod-appointment-not-translated only: why the load did not translate it. */
  reason?: string;
};

/**
 * GET /api/dev-tools/trustee-data-report: the run in progress, if any, the latest results, and
 * the latest failed run when it failed after those results were produced.
 */
export type TrusteeDataReportStatus = {
  activeRun?: TrusteeDataReportRun;
  latestCompletedRun?: TrusteeDataReportRun;
  latestFailedRun?: TrusteeDataReportRun;
};

/** Which rows to list: one kind, optionally narrowed to one field or to TOD-only rows with no status. */
export type TrusteeDataDifferenceCategory = {
  kind: TrusteeDataDifferenceKind;
  /** field and appointment-field kinds only. */
  field?: TrusteeProfileField | TrusteeAppointmentField;
  /** tod-only only. */
  statusMissing?: boolean;
};

/**
 * GET /api/dev-tools/trustee-data-report/differences: one page of the latest completed run's rows
 * in a category, sorted by trustee name. Without a completed run there are no rows and no run.
 */
export type TrusteeDataReportRows = {
  runId?: string;
  finishedAt?: string;
  /** Whether the run compared public Fax numbers. */
  comparesFax?: boolean;
  rows: TrusteeDataDifference[];
};
