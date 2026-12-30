import { Address, getFaxPhone, getOfficePhone } from '@common/cams/contact';
import { PublicContactSnapshot, Trustee, TrusteeInput } from '@common/cams/trustees';
import { normalizePhoneDigits } from '@common/cams/trustee-identity-normalization';
import {
  TRUSTEE_APPOINTMENT_FIELDS,
  TRUSTEE_DATA_EMAIL_OUTCOME_VALUES,
  TRUSTEE_PROFILE_FIELDS,
  TrusteeAppointmentField,
  TrusteeDataDifference,
  TrusteeDataEmailOutcome,
  TrusteeDataReportSummary,
  TrusteeProfileField,
} from '@common/cams/trustee-data-report';
import { AtsTrusteeRecord } from '../../adapters/types/ats.types';
import {
  formatTodFax,
  transformTrusteeRecord,
} from '../../adapters/gateways/ats/cleansing/ats-mappings';
import { orderByPrimary } from '../dataflows/trustee-load-rules';

export type ProfileSource =
  (Partial<Pick<Trustee, 'name' | 'internal'>> & { public?: PublicContactSnapshot }) | TrusteeInput;

/** A TOD record and whether it is in scope for "in TOD only", and if so, why. */
export type ScopedTodRecord = {
  record: AtsTrusteeRecord;
  inScope: boolean;
  statusMissing?: boolean;
};

const joinPresent = (parts: (string | undefined)[], separator: string) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(separator);

/**
 * Renders an address as mailing-label lines: line 1, line 2, then "City, ST ZIP". The comparison
 * treats line breaks and commas as spaces, so where a street is split between the two lines never
 * shows up as a difference.
 */
function renderAddress(address: Partial<Address> | undefined): string {
  if (!address) return '';
  const cityLine = joinPresent(
    [address.city, joinPresent([address.state, address.zipCode], ' ')],
    ', ',
  );
  return joinPresent([address.address1, address.address2, cityLine], '\n');
}

export function profileValue(
  source: ProfileSource,
  field: TrusteeProfileField,
): string | undefined {
  switch (field) {
    case 'name':
      return source.name;
    case 'companyName':
      return source.public?.companyName;
    case 'publicAddress':
      return renderAddress(source.public?.address);
    case 'internalAddress':
      return renderAddress(source.internal?.address);
    case 'phone':
      return getOfficePhone(source.public)?.number;
    case 'fax':
      return getFaxPhone(source.public)?.number;
    case 'email':
      return source.public?.email;
  }
}

export function normalizeForComparison(
  field: TrusteeProfileField,
  value: string | null | undefined,
): string {
  if (value === null || value === undefined) return '';
  // Shares its last-10-digit truncation with the trustee-match pipeline's own phone
  // normalization (@common/cams/trustee-identity-normalization), so a value carrying a leading
  // country-code digit normalizes identically in both places - previously only the match
  // pipeline truncated it, so this report could flag two equal phone numbers as a difference.
  // name/companyName/address stay on the lighter generic rule below rather than reusing that
  // module's identity-matching normalizers (which strip semantic content like trustee-role
  // suffixes and annotations): this report's purpose is to surface real content differences
  // between CAMS and the legacy TOD record, which those heavier normalizers would mask.
  // normalizePhoneDigits drops numbers shorter than 10 digits; keep their digits so two different
  // short numbers still compare as different.
  if (field === 'phone' || field === 'fax') {
    return normalizePhoneDigits(value) || value.replace(/\D/g, '');
  }
  // In an address a comma separates parts the same way a line break does, so "100 Main St,
  // Suite 200" on one line matches "100 Main St" and "Suite 200" on two.
  const isAddress = field === 'publicAddress' || field === 'internalAddress';
  const spaced = isAddress ? value.replace(/\s*[,\n]\s*/g, ' ') : value;
  return spaced.trim().replace(/\s+/g, ' ').toLowerCase();
}

function displayValue(value: string | undefined): string | undefined {
  return value?.trim() ? value : undefined;
}

function sameValue(field: TrusteeProfileField, a: ProfileSource, b: ProfileSource): boolean {
  return (
    normalizeForComparison(field, profileValue(a, field)) ===
    normalizeForComparison(field, profileValue(b, field))
  );
}

/**
 * The profile the original load would build from a TOD record, plus its fax number, which the load
 * never read.
 */
function todProfile(record: AtsTrusteeRecord): TrusteeInput {
  const profile = transformTrusteeRecord(record);
  const fax = formatTodFax(record.FAX);
  if (!fax) return profile;
  const phones = [...(profile.public.phones ?? []), { number: fax, type: 'fax' as const }];
  return { ...profile, public: { ...profile.public, phones } };
}

const fieldsToCompare = (comparesFax: boolean) =>
  TRUSTEE_PROFILE_FIELDS.filter((field) => comparesFax || field !== 'fax');

type ClosestTodRecord = {
  record: AtsTrusteeRecord;
  expected: TrusteeInput;
  fields: TrusteeProfileField[];
};

/**
 * The linked TOD records that match a CAMS trustee best, with the fields that differ in each. More
 * than one is returned when they match equally well, in selectPrimaryRecord's order.
 *
 * The original TOD load copied a merged trustee's contact from whichever linked record it
 * processed last, not from the primary one, so the best match is the record with the fewest
 * differing fields other than the internal address, then a matching internal address. The internal
 * address has an exception: the load kept an earlier record's internal contact when a later record
 * had no A2 address, so when a record has none, a match against any linked record's internal
 * address counts.
 *
 * Fax is compared only when comparesFax is set. It decides the closest record only to break a tie,
 * and only when CAMS has a fax: otherwise an empty CAMS fax would favor records without one and
 * hide the fax numbers CAMS is missing.
 */
export function findClosestTodRecords(
  camsTrustee: Trustee,
  linkedTodRecords: AtsTrusteeRecord[],
  comparesFax = false,
): ClosestTodRecord[] {
  const candidates = orderByPrimary(linkedTodRecords).map((record) => ({
    record,
    profile: todProfile(record),
  }));

  const differingFields = (expected: TrusteeInput): TrusteeProfileField[] =>
    fieldsToCompare(comparesFax).filter((field) => {
      if (sameValue(field, camsTrustee, expected)) return false;
      if (field !== 'internalAddress' || profileValue(expected, field)) return true;
      return !candidates.some(({ profile }) => sameValue(field, camsTrustee, profile));
    });

  // Fewest differing fields other than the internal address and fax first, then a matching
  // internal address, then a matching fax if CAMS has one.
  const camsHasFax = !!profileValue(camsTrustee, 'fax');
  const rank = (fields: TrusteeProfileField[]) => {
    const internal = fields.includes('internalAddress') ? 1 : 0;
    const fax = fields.includes('fax') ? 1 : 0;
    return (fields.length - internal - fax) * 4 + internal * 2 + (camsHasFax ? fax : 0);
  };
  const ranked = candidates.map(({ record, profile }) => {
    const fields = differingFields(profile);
    return { rank: rank(fields), closest: { record, expected: profile, fields } };
  });
  const best = Math.min(...ranked.map((candidate) => candidate.rank));
  return ranked.filter((candidate) => candidate.rank === best).map(({ closest }) => closest);
}

/**
 * Compares a CAMS trustee against the TOD record linked to it that matches it best, the first one
 * if several match equally well. One record is chosen for the whole profile so that a real change
 * to any field still shows.
 */
export function compareTrusteeProfile(
  camsTrustee: Trustee,
  linkedTodRecords: AtsTrusteeRecord[],
  comparesFax = false,
): TrusteeDataDifference[] {
  const todIds = linkedTodRecords.map((record) => record.ID.toString());
  const [closest] = findClosestTodRecords(camsTrustee, linkedTodRecords, comparesFax);

  return closest.fields.map((field) => {
    const camsValue = profileValue(camsTrustee, field);
    const todValue = profileValue(closest.expected, field);
    const difference: TrusteeDataDifference = {
      kind: 'field',
      camsTrusteeId: camsTrustee.trusteeId,
      todIds,
      trusteeName: camsTrustee.name,
      field,
      comparedTodId: closest.record.ID.toString(),
      camsValue: displayValue(camsValue),
      todValue: displayValue(todValue),
    };
    return difference;
  });
}

/**
 * Lists a trustee whose linked TOD records hold different values for a profile field, so the
 * Office of Oversight can review them. A trustee can have several records on purpose (one per
 * chapter or region, or one per appointment after a reappointment), and staff update only the
 * record a change was asked for, so the records can drift apart. Values are compared as the report
 * compares CAMS with TOD; a record with no value for a field does not disagree with one that has.
 * Fax is included only when comparesFax is set.
 */
export function findDisagreeingTodRecords(
  camsTrustee: Trustee,
  linkedTodRecords: AtsTrusteeRecord[],
  comparesFax = false,
): TrusteeDataDifference[] {
  if (linkedTodRecords.length < 2) return [];
  const records = [...linkedTodRecords]
    .sort((a, b) => a.ID - b.ID)
    .map((record) => ({ todId: record.ID.toString(), profile: todProfile(record) }));

  const disagreeingFields = fieldsToCompare(comparesFax).filter((field) => {
    const values = new Set(
      records
        .map(({ profile }) => normalizeForComparison(field, profileValue(profile, field)))
        .filter(Boolean),
    );
    return values.size > 1;
  });
  if (disagreeingFields.length === 0) return [];

  return [
    {
      kind: 'tod-records-disagree',
      camsTrusteeId: camsTrustee.trusteeId,
      todIds: linkedTodRecords.map((record) => record.ID.toString()),
      trusteeName: camsTrustee.name,
      disagreeingFields,
      todRecords: records.map(({ todId, profile }) => ({
        todId,
        values: Object.fromEntries(
          disagreeingFields.flatMap((field) => {
            const value = displayValue(profileValue(profile, field));
            return value ? [[field, value]] : [];
          }),
        ),
      })),
    },
  ];
}

export function findTodOnly(
  todRecords: ScopedTodRecord[],
  linkedTruIds: Set<string>,
): TrusteeDataDifference[] {
  return todRecords
    .filter(({ record, inScope }) => inScope && !linkedTruIds.has(record.ID.toString()))
    .map(({ record, statusMissing }) => ({
      kind: 'tod-only',
      todIds: [record.ID.toString()],
      trusteeName: transformTrusteeRecord(record).name,
      ...(statusMissing ? { todStatusMissing: true } : {}),
    }));
}

export function findCamsOnly(
  camsTrustees: Trustee[],
  existingTodIds: Set<string>,
): TrusteeDataDifference[] {
  return camsTrustees
    .filter((trustee) => !(trustee.legacy?.truIds ?? []).some((id) => existingTodIds.has(id)))
    .map((trustee) => ({
      kind: 'cams-only',
      camsTrusteeId: trustee.trusteeId,
      todIds: trustee.legacy?.truIds ?? [],
      trusteeName: trustee.name,
    }));
}

export function summarize(
  differences: TrusteeDataDifference[],
  trusteesCompared: number,
): TrusteeDataReportSummary {
  const fieldDifferencesByField = Object.fromEntries(
    TRUSTEE_PROFILE_FIELDS.map((field) => [field, 0]),
  ) as Record<TrusteeProfileField, number>;
  const summary: TrusteeDataReportSummary = {
    trusteesCompared,
    todOnly: 0,
    todOnlyStatusMissing: 0,
    camsOnly: 0,
    fieldDifferences: 0,
    fieldDifferencesByField,
    appointmentsTodOnly: 0,
    appointmentsCamsOnly: 0,
    appointmentFieldDifferences: 0,
    appointmentFieldDifferencesByField: Object.fromEntries(
      TRUSTEE_APPOINTMENT_FIELDS.map((field) => [field, 0]),
    ) as Record<TrusteeAppointmentField, number>,
    appointmentsDivisionsNarrowed: 0,
    todAppointmentsNotTranslated: 0,
    todRecordsDisagree: 0,
    changedOrCreatedInCams: 0,
    differedSinceLoad: 0,
    emailOutcomes: Object.fromEntries(
      TRUSTEE_DATA_EMAIL_OUTCOME_VALUES.map((outcome) => [outcome, 0]),
    ) as Record<TrusteeDataEmailOutcome, number>,
  };

  for (const difference of differences) {
    if (difference.emailOutcome) summary.emailOutcomes[difference.emailOutcome]++;
    if (difference.cause?.type === 'since-load') summary.differedSinceLoad++;
    else if (difference.cause) summary.changedOrCreatedInCams++;
    if (difference.kind === 'tod-only') {
      summary.todOnly++;
      if (difference.todStatusMissing) summary.todOnlyStatusMissing++;
    }
    if (difference.kind === 'cams-only') summary.camsOnly++;
    if (difference.kind === 'field' && difference.field) {
      summary.fieldDifferences++;
      fieldDifferencesByField[difference.field as TrusteeProfileField]++;
    }
    if (difference.kind === 'appointment-tod-only') summary.appointmentsTodOnly++;
    if (difference.kind === 'appointment-cams-only') summary.appointmentsCamsOnly++;
    if (difference.kind === 'appointment-field' && difference.field) {
      summary.appointmentFieldDifferences++;
      summary.appointmentFieldDifferencesByField[difference.field as TrusteeAppointmentField]++;
    }
    if (difference.kind === 'appointment-divisions-narrowed') {
      summary.appointmentsDivisionsNarrowed++;
    }
    if (difference.kind === 'tod-appointment-not-translated') {
      summary.todAppointmentsNotTranslated++;
    }
    if (difference.kind === 'tod-records-disagree') summary.todRecordsDisagree++;
  }

  return summary;
}
