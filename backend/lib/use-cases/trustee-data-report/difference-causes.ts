import { getDivisionCodes } from '@common/cams/trustee-appointments';
import { TrusteeHistory } from '@common/cams/trustees';
import {
  TrusteeAppointmentField,
  TrusteeDataCause,
  TrusteeDataDifference,
  TrusteeProfileField,
} from '@common/cams/trustee-data-report';
import {
  ACMS_SYSTEM_USER_REFERENCE,
  SYSTEM_USER_REFERENCE,
  TOD_FAX_LOAD_USER_REFERENCE,
} from '@common/cams/auditable';
import { normalizeForComparison, ProfileSource, profileValue } from './compare-trustee-profiles';
import { fieldValue } from './compare-trustee-appointments';

const SYSTEM_USER_IDS = [
  SYSTEM_USER_REFERENCE.id,
  ACMS_SYSTEM_USER_REFERENCE.id,
  TOD_FAX_LOAD_USER_REFERENCE.id,
];

const SINCE_LOAD: TrusteeDataCause = { type: 'since-load' };

const isCamsUserChange = (entry: TrusteeHistory) => !SYSTEM_USER_IDS.includes(entry.updatedBy.id);

const profileFieldChanged = (
  before: ProfileSource,
  after: ProfileSource,
  field: TrusteeProfileField,
) =>
  normalizeForComparison(field, profileValue(before, field)) !==
  normalizeForComparison(field, profileValue(after, field));

/**
 * Whether the entry recorded the creation of the trustee. Creating a trustee writes only the name
 * and public contact entries, so a first edit of anything else, which has no before, is an edit.
 */
const isTrusteeCreation = (entry: TrusteeHistory) =>
  !entry.before &&
  (entry.documentType === 'AUDIT_NAME' || entry.documentType === 'AUDIT_PUBLIC_CONTACT');

/** Whether the entry edited this profile field: its value differs between before and after. */
function editsProfileField(entry: TrusteeHistory, field: TrusteeProfileField): boolean {
  if (isTrusteeCreation(entry)) return false;
  switch (entry.documentType) {
    case 'AUDIT_NAME':
      return profileFieldChanged({ name: entry.before }, { name: entry.after }, field);
    case 'AUDIT_PUBLIC_CONTACT':
      return profileFieldChanged({ public: entry.before }, { public: entry.after }, field);
    case 'AUDIT_INTERNAL_CONTACT':
      return profileFieldChanged({ internal: entry.before }, { internal: entry.after }, field);
    default:
      return false;
  }
}

const divisionSet = (appointment: Parameters<typeof getDivisionCodes>[0]) =>
  [...getDivisionCodes(appointment)].sort().join(',');

function editsAppointment(
  entry: TrusteeHistory,
  row: TrusteeDataDifference,
): entry is TrusteeHistory & { documentType: 'AUDIT_APPOINTMENT' } {
  return (
    entry.documentType === 'AUDIT_APPOINTMENT' && entry.appointmentId === row.camsAppointmentId
  );
}

function editsAppointmentField(
  entry: TrusteeHistory,
  row: TrusteeDataDifference,
  field: TrusteeAppointmentField,
): boolean {
  return (
    editsAppointment(entry, row) &&
    !!entry.before &&
    fieldValue(entry.before, field) !== fieldValue(entry.after!, field)
  );
}

function narrowsDivisions(entry: TrusteeHistory, row: TrusteeDataDifference): boolean {
  return (
    editsAppointment(entry, row) &&
    !!entry.before &&
    divisionSet(entry.before) !== divisionSet(entry.after!)
  );
}

/** The user and date of the latest of the entries, if any. */
function latestChange(entries: TrusteeHistory[]) {
  const latest = entries.reduce<TrusteeHistory | undefined>(
    (newest, entry) => (!newest || entry.updatedOn > newest.updatedOn ? entry : newest),
    undefined,
  );
  return latest && { updatedBy: latest.updatedBy.name, updatedOn: latest.updatedOn };
}

function causeFrom(
  type: 'changed-in-cams' | 'created-in-cams',
  entries: TrusteeHistory[],
): TrusteeDataCause {
  const change = latestChange(entries.filter(isCamsUserChange));
  return change ? { type, ...change } : SINCE_LOAD;
}

const createsAppointment = (entry: TrusteeHistory, row: TrusteeDataDifference) =>
  editsAppointment(entry, row) && !entry.before;

/**
 * The cause of a difference in an appointment that both systems have: a change to what differs,
 * or else the creation of the appointment in CAMS, which came after the load.
 */
function appointmentDifferenceCause(
  row: TrusteeDataDifference,
  history: TrusteeHistory[],
  isChange: (entry: TrusteeHistory) => boolean,
): TrusteeDataCause {
  const changed = causeFrom('changed-in-cams', history.filter(isChange));
  if (changed.type !== 'since-load') return changed;
  return causeFrom(
    'created-in-cams',
    history.filter((entry) => createsAppointment(entry, row)),
  );
}

/** The cause of a row, or none for rows about something that exists only in TOD. */
function causeOf(
  row: TrusteeDataDifference,
  history: TrusteeHistory[],
): TrusteeDataCause | undefined {
  switch (row.kind) {
    case 'field':
      return causeFrom(
        'changed-in-cams',
        history.filter((entry) => editsProfileField(entry, row.field as TrusteeProfileField)),
      );
    case 'appointment-field':
      return appointmentDifferenceCause(row, history, (entry) =>
        editsAppointmentField(entry, row, row.field as TrusteeAppointmentField),
      );
    case 'appointment-divisions-narrowed':
      return appointmentDifferenceCause(row, history, (entry) => narrowsDivisions(entry, row));
    case 'cams-only':
      return causeFrom(
        'created-in-cams',
        history.filter((entry) => entry.documentType === 'AUDIT_NAME' && !entry.before),
      );
    case 'appointment-cams-only':
      return causeFrom(
        'created-in-cams',
        history.filter((entry) => createsAppointment(entry, row)),
      );
    case 'tod-only':
    case 'appointment-tod-only':
    case 'tod-appointment-not-translated':
    case 'tod-records-disagree':
      return undefined;
    default:
      return assertNever(row.kind);
  }
}

function assertNever(kind: never): never {
  throw new Error(`No cause rule for difference kind ${kind}`);
}

/**
 * Adds a cause to each row that CAMS can be blamed for. An edit is the cause of a field row only
 * when it changed that field; edits by the system, ACMS and the TOD fax load are not CAMS user changes. The latest
 * qualifying edit names the user and date. Rows only TOD has get no cause.
 *
 * @param history - trustee history entries, for any trustees; each row uses its own trustee's.
 */
export function assignCauses(
  differences: TrusteeDataDifference[],
  history: TrusteeHistory[],
): TrusteeDataDifference[] {
  return differences.map((row) => {
    const own = history.filter((entry) => entry.trusteeId === row.camsTrusteeId);
    const cause = causeOf(row, own);
    return cause ? { ...row, cause } : row;
  });
}
