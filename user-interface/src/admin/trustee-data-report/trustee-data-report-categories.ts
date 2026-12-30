import {
  StoredTrusteeDataReportSummary,
  TRUSTEE_APPOINTMENT_FIELDS,
  TRUSTEE_DATA_EMAIL_OUTCOME_VALUES,
  TRUSTEE_PROFILE_FIELDS,
  TrusteeAppointmentField,
  TrusteeDataDifferenceCategory,
  TrusteeDataDifferenceKind,
  TrusteeDataEmailOutcome,
  TrusteeProfileField,
} from '@common/cams/trustee-data-report';

export const FIELD_LABELS: Record<TrusteeProfileField, string> = {
  name: 'Name',
  companyName: 'Company name',
  publicAddress: 'Public address',
  internalAddress: 'Internal address',
  phone: 'Phone',
  fax: 'Fax',
  email: 'Email',
};

export const APPOINTMENT_FIELD_LABELS: Record<TrusteeAppointmentField, string> = {
  status: 'Status',
  appointedDate: 'Appointed date',
  effectiveDate: 'Status effective date',
};

/** What happened to the notification email to the Office of Oversight, in plain words. */
export const EMAIL_OUTCOME_LABELS: Record<TrusteeDataEmailOutcome, string> = {
  sent: 'Sent',
  failed: 'Failed',
  'no-record': 'No record',
  'before-emails': 'Before emails existed',
  'older-than-records': 'Older than records',
  'no-email-for-new-trustees': 'No email is sent for new trustees',
  'no-email-for-internal-contact-changes': 'No email is sent for internal contact changes',
};

export const DIFFERENCES_PATH = '/admin/trustee-data-report/differences';

/**
 * One count on the Trustee Data Report tab. A count with a category links to the rows behind it,
 * and `noun` names those rows so "36 trustees in TOD only" reads on its own.
 */
export type ReportCount = {
  key: string;
  label: string;
  value: (summary: Partial<StoredTrusteeDataReportSummary>) => number | undefined;
  category?: TrusteeDataDifferenceCategory;
  noun?: { one: string; many: string };
};

/** A count that links to the rows behind it. */
export type LinkedCount = ReportCount & Required<Pick<ReportCount, 'category' | 'noun'>>;

export const isLinked = (count: ReportCount): count is LinkedCount =>
  !!count.category && !!count.noun;

const PROFILE_DIFFERENCES_LABEL = 'Profile differences';
const APPOINTMENT_DIFFERENCES_LABEL = 'Appointment differences';

const differences = (name: string) => ({
  one: `${name} difference`,
  many: `${name} differences`,
});

/** The tab's counts in table order. */
export const REPORT_COUNTS: ReportCount[] = [
  {
    key: 'cams-only',
    label: 'In CAMS only',
    value: (s) => s.camsOnly,
    category: { kind: 'cams-only' },
    noun: { one: 'trustee in CAMS only', many: 'trustees in CAMS only' },
  },
  {
    key: 'tod-only',
    label: 'In TOD only',
    value: (s) => s.todOnly,
    category: { kind: 'tod-only' },
    noun: { one: 'trustee in TOD only', many: 'trustees in TOD only' },
  },
  {
    key: 'tod-only-status-missing',
    // Part of In TOD only; the label says so, since an indent is easy to miss.
    label: 'In TOD only, status missing (needs review)',
    value: (s) => s.todOnlyStatusMissing,
    category: { kind: 'tod-only', statusMissing: true },
    noun: {
      one: 'trustee in TOD only with status missing',
      many: 'trustees in TOD only with status missing',
    },
  },
  // Trustees in both systems, matched by TOD ID: the ones whose profiles and appointments the
  // differences below come from.
  {
    key: 'trustees-compared',
    label: 'Compared (between CAMS and TOD)',
    value: (s) => s.trusteesCompared,
  },
  {
    key: 'field-differences',
    label: PROFILE_DIFFERENCES_LABEL,
    value: (s) => s.fieldDifferences,
    category: { kind: 'field' },
    noun: differences('profile'),
  },
  {
    key: 'appointments-tod-only',
    label: 'Appointments in TOD only',
    value: (s) => s.appointmentsTodOnly,
    category: { kind: 'appointment-tod-only' },
    noun: { one: 'appointment in TOD only', many: 'appointments in TOD only' },
  },
  {
    key: 'appointments-cams-only',
    label: 'Appointments in CAMS only',
    value: (s) => s.appointmentsCamsOnly,
    category: { kind: 'appointment-cams-only' },
    noun: { one: 'appointment in CAMS only', many: 'appointments in CAMS only' },
  },
  {
    key: 'appointment-field-differences',
    label: APPOINTMENT_DIFFERENCES_LABEL,
    value: (s) => s.appointmentFieldDifferences,
    category: { kind: 'appointment-field' },
    noun: differences('appointment'),
  },
  {
    key: 'appointments-divisions-narrowed',
    label: 'Divisions narrowed in CAMS',
    value: (s) => s.appointmentsDivisionsNarrowed,
    category: { kind: 'appointment-divisions-narrowed' },
    noun: {
      one: 'appointment with divisions narrowed in CAMS',
      many: 'appointments with divisions narrowed in CAMS',
    },
  },
  {
    key: 'tod-appointments-not-translated',
    label: 'TOD appointments not translated',
    value: (s) => s.todAppointmentsNotTranslated,
    category: { kind: 'tod-appointment-not-translated' },
    noun: { one: 'TOD appointment not translated', many: 'TOD appointments not translated' },
  },
  // A finding about TOD alone: a trustee whose linked TOD records hold different values.
  {
    key: 'tod-records-disagree',
    label: 'Linked TOD records disagree',
    value: (s) => s.todRecordsDisagree,
    category: { kind: 'tod-records-disagree' },
    noun: {
      one: 'trustee whose linked TOD records disagree',
      many: 'trustees whose linked TOD records disagree',
    },
  },
  // No category: no list holds just these rows. Listing by cause comes with filtering (Slice 5b).
  {
    key: 'changed-or-created-in-cams',
    label: 'Changed or created in CAMS',
    value: (s) => s.changedOrCreatedInCams,
  },
  {
    key: 'differed-since-load',
    label: 'Differed since load',
    value: (s) => s.differedSinceLoad,
  },
];

/**
 * One field's share of Profile differences or Appointment differences. Not rows on the tab: the
 * list page's Field filter narrows to these, so a link such as `?kind=field&field=phone` still
 * names its list ("6 phone differences").
 */
const FIELD_FILTER_COUNTS: LinkedCount[] = [
  ...TRUSTEE_PROFILE_FIELDS.map((field): LinkedCount => ({
    key: `field-${field}`,
    label: FIELD_LABELS[field],
    value: (s) => s.fieldDifferencesByField?.[field],
    category: { kind: 'field', field },
    noun: differences(FIELD_LABELS[field].toLowerCase()),
  })),
  ...TRUSTEE_APPOINTMENT_FIELDS.map((field): LinkedCount => ({
    key: `appointment-field-${field}`,
    label: APPOINTMENT_FIELD_LABELS[field],
    value: (s) => s.appointmentFieldDifferencesByField?.[field],
    category: { kind: 'appointment-field', field },
    // "Status" alone would read as a trustee status; say it is the appointment's.
    noun: differences(
      field === 'status' ? 'appointment status' : APPOINTMENT_FIELD_LABELS[field].toLowerCase(),
    ),
  })),
];

export type FieldFilterOption = { value: string; label: string };

/**
 * The Field filter's choices for a list that has fields: "All fields", then each field, with
 * counts when the summary of the run the rows came from is known. Empty for lists without fields.
 * Fax is a choice only for a run that compared fax numbers.
 */
export function fieldFilterOptions(
  kind: TrusteeDataDifferenceKind,
  summary?: Partial<StoredTrusteeDataReportSummary>,
  comparesFax = false,
): FieldFilterOption[] {
  const fields = FIELD_FILTER_COUNTS.filter(
    ({ category }) => category.kind === kind && (comparesFax || category.field !== 'fax'),
  );
  if (fields.length === 0) return [];
  const values = fields.map((count) => (summary ? count.value(summary) : undefined));
  // Each difference has exactly one field, so the fields' counts add up to the list's total.
  const total = values.every((value) => value !== undefined)
    ? values.reduce((sum: number, value) => sum + (value as number), 0)
    : undefined;
  const withCount = (label: string, value: number | undefined) =>
    value === undefined ? label : `${label} (${value.toLocaleString('en-US')})`;
  return [
    { value: '', label: withCount('All fields', total) },
    ...fields.map((count, i) => ({
      value: count.category.field as string,
      label: withCount(count.label, values[i]),
    })),
  ];
}

/**
 * For a CAMS-caused row with no outcome: the run could not read email records, the change was too
 * recent to be sure, or the run predates outcomes. Kept apart from 'No record', which means the
 * records were read and held no notification for the change.
 */
export const EMAIL_OUTCOME_NOT_AVAILABLE = 'Email outcome not available';

/** CAMS-caused rows with no outcome, so the outcome counts add up to "Changed or created in CAMS". */
function emailOutcomeNotAvailable(s: Partial<StoredTrusteeDataReportSummary>): number | undefined {
  if (s.changedOrCreatedInCams === undefined || !s.emailOutcomes) return undefined;
  const withOutcome = Object.values(s.emailOutcomes).reduce((sum, n) => sum + n, 0);
  return s.changedOrCreatedInCams - withOutcome;
}

/**
 * Counts of CAMS-caused rows by notification email outcome; the changes for which CAMS sends no
 * email (new trustees, internal contact edits) after the five outcomes, then the rows with none.
 */
export const EMAIL_OUTCOME_COUNTS: ReportCount[] = [
  ...TRUSTEE_DATA_EMAIL_OUTCOME_VALUES.map((outcome): ReportCount => ({
    key: `email-${outcome}`,
    label: EMAIL_OUTCOME_LABELS[outcome],
    value: (s) => s.emailOutcomes?.[outcome],
  })),
  {
    key: 'email-not-available',
    label: EMAIL_OUTCOME_NOT_AVAILABLE,
    value: emailOutcomeNotAvailable,
  },
];

/** "36 trustees in TOD only". */
export function describeCount(count: LinkedCount, value: number): string {
  return `${value.toLocaleString('en-US')} ${value === 1 ? count.noun.one : count.noun.many}`;
}

export function categoryQuery({ kind, field, statusMissing }: TrusteeDataDifferenceCategory) {
  const params = new URLSearchParams({ kind });
  if (field) params.set('field', field);
  if (statusMissing) params.set('statusMissing', 'true');
  return params.toString();
}

/** The count a drill-in URL's category names, if it names one the tab links to. */
export function findCount(params: URLSearchParams): LinkedCount | undefined {
  return [...REPORT_COUNTS.filter(isLinked), ...FIELD_FILTER_COUNTS].find(
    ({ category }) =>
      category.kind === params.get('kind') &&
      (category.field ?? null) === params.get('field') &&
      (category.statusMissing ? 'true' : null) === params.get('statusMissing'),
  );
}
