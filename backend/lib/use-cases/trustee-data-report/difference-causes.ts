import { getDivisionCodes } from '@common/cams/trustee-appointments';
import { TrusteeHistory } from '@common/cams/trustees';
import {
  TrusteeAppointmentField,
  TrusteeDataCause,
  TrusteeDataDifference,
  TrusteeProfileField,
} from '@common/cams/trustee-data-report';
import { ACMS_SYSTEM_USER_REFERENCE, SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { normalizeForComparison, ProfileSource, profileValue } from './compare-trustee-profiles';
import { fieldValue } from './compare-trustee-appointments';

const SYSTEM_USER_IDS = [SYSTEM_USER_REFERENCE.id, ACMS_SYSTEM_USER_REFERENCE.id];

/** Rows about something that exists only in TOD: nothing in CAMS to attribute them to. */
const KINDS_WITHOUT_CAUSE: TrusteeDataDifference['kind'][] = [
  'tod-only',
  'appointment-tod-only',
  'tod-appointment-not-translated',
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

/** Whether the entry edited this profile field: its value differs between before and after. */
function editsProfileField(entry: TrusteeHistory, field: TrusteeProfileField): boolean {
  if (!entry.before) return false;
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

function causeOf(row: TrusteeDataDifference, history: TrusteeHistory[]): TrusteeDataCause {
  switch (row.kind) {
    case 'field':
      return causeFrom(
        'changed-in-cams',
        history.filter((entry) => editsProfileField(entry, row.field as TrusteeProfileField)),
      );
    case 'appointment-field':
      return causeFrom(
        'changed-in-cams',
        history.filter((entry) =>
          editsAppointmentField(entry, row, row.field as TrusteeAppointmentField),
        ),
      );
    case 'appointment-divisions-narrowed':
      return causeFrom(
        'changed-in-cams',
        history.filter((entry) => narrowsDivisions(entry, row)),
      );
    case 'cams-only':
      return causeFrom(
        'created-in-cams',
        history.filter((entry) => entry.documentType === 'AUDIT_NAME' && !entry.before),
      );
    default:
      return causeFrom(
        'created-in-cams',
        history.filter((entry) => editsAppointment(entry, row) && !entry.before),
      );
  }
}

/**
 * Adds a cause to each row that CAMS can be blamed for. An edit is the cause of a field row only
 * when it changed that field; edits by the system and ACMS are not CAMS user changes. The latest
 * qualifying edit names the user and date. Rows only TOD has get no cause.
 *
 * @param history - trustee history entries, for any trustees; each row uses its own trustee's.
 */
export function assignCauses(
  differences: TrusteeDataDifference[],
  history: TrusteeHistory[],
): TrusteeDataDifference[] {
  return differences.map((row) => {
    if (KINDS_WITHOUT_CAUSE.includes(row.kind)) return row;
    const own = history.filter((entry) => entry.trusteeId === row.camsTrusteeId);
    return { ...row, cause: causeOf(row, own) };
  });
}
