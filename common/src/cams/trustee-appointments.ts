import { Auditable } from './auditable';
import { Identifiable } from './document';
import { AppointmentType, AppointmentChapterType, AppointmentStatus } from './trustees';
import { VALID, ValidatorFunction, ValidatorResult, ValidationSpec } from './validation';
import { CaseChapter } from './cases';

const chapter7AppointmentTypes: readonly AppointmentType[] = [
  'panel',
  'off-panel',
  'elected',
  'converted-case',
];
const chapter11AppointmentTypes: readonly AppointmentType[] = ['case-by-case'];
const chapter11SubchapterVAppointmentTypes: readonly AppointmentType[] = ['pool', 'out-of-pool'];
const chapter12AppointmentTypes: readonly AppointmentType[] = ['standing', 'case-by-case'];
const chapter13AppointmentTypes: readonly AppointmentType[] = ['standing', 'case-by-case'];

export const chapterAppointmentTypeMap: Record<AppointmentChapterType, readonly AppointmentType[]> =
  {
    '7': chapter7AppointmentTypes,
    '11': chapter11AppointmentTypes,
    '11-subchapter-v': chapter11SubchapterVAppointmentTypes,
    '12': chapter12AppointmentTypes,
    '13': chapter13AppointmentTypes,
  };

export function isChapter12Standing(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return chapter === '12' && appointmentType === 'standing';
}

export function isChapter13Standing(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return chapter === '13' && appointmentType === 'standing';
}

export function isChapter7Elected(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return chapter === '7' && appointmentType === 'elected';
}

export function isChapter11CaseByCase(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return chapter === '11' && appointmentType === 'case-by-case';
}

export function isChapter12Or13CaseByCase(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return (chapter === '12' || chapter === '13') && appointmentType === 'case-by-case';
}

export function isChapter7Panel(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return chapter === '7' && appointmentType === 'panel';
}

export function isChapter7OffPanel(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return chapter === '7' && appointmentType === 'off-panel';
}

export function isChapter7Converted(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return chapter === '7' && appointmentType === 'converted-case';
}

export function isChapter11SubchapterV(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): boolean {
  return (
    chapter === '11-subchapter-v' && chapterAppointmentTypeMap[chapter].includes(appointmentType)
  );
}

export function formatAppointmentStatus(status: AppointmentStatus): string {
  const statusLabels: Record<AppointmentStatus, string> = {
    active: 'Active',
    inactive: 'Inactive',
    'voluntarily-suspended': 'Voluntarily Suspended',
    'involuntarily-suspended': 'Involuntarily Suspended',
    deceased: 'Deceased',
    resigned: 'Resigned',
    terminated: 'Terminated',
    removed: 'Removed',
  };

  return statusLabels[status];
}

const statusOptionsConfig: Record<
  AppointmentChapterType,
  Partial<Record<AppointmentType, readonly AppointmentStatus[]>>
> = {
  '7': {
    panel: ['active', 'voluntarily-suspended', 'involuntarily-suspended'],
    'off-panel': ['deceased', 'resigned', 'terminated'],
    elected: ['active', 'inactive'],
    'converted-case': ['active', 'inactive'],
  },
  '11': {
    'case-by-case': ['active', 'inactive'],
  },
  '11-subchapter-v': {
    pool: ['active'],
    'out-of-pool': ['deceased', 'removed', 'resigned'],
  },
  '12': {
    standing: ['active', 'deceased', 'resigned', 'terminated'],
    'case-by-case': ['active', 'inactive'],
  },
  '13': {
    standing: ['active', 'deceased', 'resigned', 'terminated'],
    'case-by-case': ['active', 'inactive'],
  },
};

export function getStatusOptions(
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
): readonly AppointmentStatus[] {
  const defaultStatusOptions: AppointmentStatus[] = ['active', 'inactive'];
  if (!statusOptionsConfig[chapter]) return defaultStatusOptions;
  return statusOptionsConfig[chapter][appointmentType] || defaultStatusOptions;
}

export type TrusteeAppointmentInput = {
  chapter: AppointmentChapterType;
  appointmentType: AppointmentType;
  courtId: string;
  divisionCode?: string; // Deprecated: kept for backward compatibility
  divisionCodes?: string[]; // New: array of division codes
  appointedDate: string;
  status: AppointmentStatus;
  effectiveDate: string;
  courtName?: string;
  courtDivisionName?: string;
};

export type TrusteeAppointment = Auditable &
  Identifiable & {
    trusteeId: string;
    chapter: AppointmentChapterType;
    appointmentType: AppointmentType;
    courtId: string;
    divisionCode?: string; // Deprecated: kept for backward compatibility
    divisionCodes?: string[]; // New: array of division codes
    appointedDate: string;
    status: AppointmentStatus;
    effectiveDate: string;
    courtName?: string;
    courtDivisionName?: string;
  };

const validateAppointmentTypeForChapter: ValidatorFunction = (obj: unknown): ValidatorResult => {
  const appointment = obj as TrusteeAppointmentInput;
  const { chapter, appointmentType } = appointment;

  if (!chapter || !appointmentType) {
    return VALID;
  }

  // chapter is typed as the closed AppointmentChapterType union, but this validator runs
  // against untrusted input cast from an HTTP request body -- an unrecognized string value
  // would make this an undefined lookup. Defaults to an empty list (matching
  // getStatusOptions' existing guard below) so an out-of-range chapter fails validation
  // cleanly instead of throwing a TypeError.
  const validAppointmentTypes = chapterAppointmentTypeMap[chapter] ?? [];
  if (!validAppointmentTypes.includes(appointmentType)) {
    return {
      reasonMap: {
        $: {
          reasons: [`Appointment type "${appointmentType}" is not valid for chapter ${chapter}`],
        },
      },
    };
  }

  return VALID;
};

const validateStatusForChapterAndAppointmentType: ValidatorFunction = (
  obj: unknown,
): ValidatorResult => {
  const appointment = obj as TrusteeAppointmentInput;
  const { chapter, appointmentType, status } = appointment;

  if (!chapter || !appointmentType || !status) {
    return VALID;
  }

  const validStatuses = getStatusOptions(chapter, appointmentType);
  if (!validStatuses.includes(status)) {
    return {
      reasonMap: {
        $: {
          reasons: [
            `Status "${status}" is not valid for chapter ${chapter} with appointment type "${appointmentType}"`,
          ],
        },
      },
    };
  }

  return VALID;
};

const validateDivisionCodes: ValidatorFunction = (obj: unknown): ValidatorResult => {
  const appointment = obj as TrusteeAppointmentInput;
  const { divisionCode, divisionCodes } = appointment;

  // Filter out empty/falsy entries from divisionCodes
  const validDivisionCodes = divisionCodes?.filter((code) => !!code?.trim()) ?? [];

  const hasLegacyDivision = typeof divisionCode === 'string' && divisionCode.trim().length > 0;
  const hasNewDivision = validDivisionCodes.length > 0;

  // At least one non-empty division must be specified (either old or new format)
  if (!hasLegacyDivision && !hasNewDivision) {
    return {
      reasonMap: {
        $: {
          reasons: ['At least one division must be specified'],
        },
      },
    };
  }

  return VALID;
};

export const TRUSTEE_APPOINTMENTS_INTERNAL_SPEC: Readonly<ValidationSpec<TrusteeAppointmentInput>> =
  {
    $: [
      validateAppointmentTypeForChapter,
      validateStatusForChapterAndAppointmentType,
      validateDivisionCodes,
    ],
  };

/**
 * Resolves an appointment's division codes, falling back from the current `divisionCodes`
 * array to the deprecated singular `divisionCode` only when `divisionCodes` itself is absent
 * -- not merely empty, so an explicit empty array is never silently replaced by the legacy
 * field. Centralizes a fallback that was previously reimplemented inline at each call site.
 */
export function getDivisionCodes(appointment: {
  divisionCode?: string;
  divisionCodes?: string[];
}): string[] {
  return (appointment.divisionCodes ?? [appointment.divisionCode]).filter(Boolean) as string[];
}

/**
 * Normalizes a chapter string for comparison. Removes leading zeros and extracts the base
 * chapter number from subchapter variants. Examples: "07" -> "7", "11-subchapter-v" -> "11".
 */
export function normalizeChapter(chapter: string): string {
  const match = new RegExp(/^0*(\d+)/).exec(chapter);
  if (!match) return chapter.toLowerCase();
  return match[1];
}

/**
 * Determines whether an appointment covers a given division, checking both the deprecated
 * singular `divisionCode` and the current `divisionCodes` array (modern appointments,
 * including multi-division panel appointments, only populate `divisionCodes`).
 */
export function appointmentCoversDivision(
  appointment: TrusteeAppointment,
  divisionCode: string,
): boolean {
  return (
    appointment.divisionCode === divisionCode ||
    getDivisionCodes(appointment).includes(divisionCode)
  );
}

function appointmentCoversCase(
  appointment: TrusteeAppointment,
  courtId: string,
  divisionCode: string,
  normalizedChapter: string,
): boolean {
  return (
    appointment.courtId === courtId &&
    appointmentCoversDivision(appointment, divisionCode) &&
    normalizeChapter(appointment.chapter) === normalizedChapter
  );
}

/**
 * Determines whether a SINGLE one of a trustee's active appointments matches court + division +
 * chapter all on that same record -- the one shared coverage rule every layer agrees on: the
 * backend's auto-match pipeline, trustee-search filtering, and the coverage result that
 * identity-task approval and the remap record (CAMS-956 appointment tasks). Living here keeps
 * every caller from drifting into disagreeing about what counts as coverage.
 */
export function isAppointmentMatch(
  appointments: TrusteeAppointment[],
  courtId: string,
  divisionCode: string,
  chapter: string | undefined,
): boolean {
  if (!chapter) return false;
  const normalizedChapter = normalizeChapter(chapter);
  return appointments.some(
    (a) =>
      a.status === 'active' && appointmentCoversCase(a, courtId, divisionCode, normalizedChapter),
  );
}

/**
 * Same court + division + chapter rule as isAppointmentMatch, but for an appointment of ANY
 * status. Distinguishes a trustee who has no appointment for a case's court/division/chapter
 * from one whose appointment exists but is not active (CAMS-956 appointment-task reason).
 */
export function hasAppointmentForCase(
  appointments: TrusteeAppointment[],
  courtId: string,
  divisionCode: string,
  chapter: string | undefined,
): boolean {
  if (!chapter) return false;
  const normalizedChapter = normalizeChapter(chapter);
  return appointments.some((a) =>
    appointmentCoversCase(a, courtId, divisionCode, normalizedChapter),
  );
}

/**
 * How closely one of a trustee's appointments agrees with a task's (court, division, chapter)
 * tuple and active status -- CAMS-956 Slice 2's Appointments table ranks a trustee's appointments
 * by this (closest agreement first) and marks the per-field cells that differ. score is the count
 * of the four fields that match (0-4); isActive is reported separately from matchesCourt/
 * matchesDivision/matchesChapter because an appointment can match the tuple exactly and still not
 * cover the case if it isn't active (the 'appointment-inactive' task reason).
 */
export type AppointmentAgreement = {
  matchesCourt: boolean;
  matchesDivision: boolean;
  matchesChapter: boolean;
  isActive: boolean;
  score: number;
};

export function scoreAppointmentAgreement(
  appointment: TrusteeAppointment,
  courtId: string,
  divisionCode: string,
  chapter: string,
): AppointmentAgreement {
  const matchesCourt = appointment.courtId === courtId;
  const matchesDivision = appointmentCoversDivision(appointment, divisionCode);
  const matchesChapter = normalizeChapter(appointment.chapter) === normalizeChapter(chapter);
  const isActive = appointment.status === 'active';
  const score = [matchesCourt, matchesDivision, matchesChapter, isActive].filter(Boolean).length;
  return { matchesCourt, matchesDivision, matchesChapter, isActive, score };
}

export type AppointmentCoverageCase = {
  caseId: string;
  courtId: string;
  courtDivisionCode: string;
  chapter: string;
};

/**
 * Filters a set of cases down to the ones a trustee's appointments do NOT cover (per
 * isAppointmentMatch). A verification can affect multiple cases at once (the court reported
 * the same trustee demographic string across several filings), and a trustee resolving one of
 * them isn't guaranteed to hold a covering appointment for all of them -- same district,
 * different chapter is a routine split, so the cases a trustee does not cover need handling of
 * their own. TrusteeMatchVerificationUseCase.approveVerification checks coverage per placeholder
 * row independently of this function, opening an appointment task for each uncovered case.
 */
export function getUncoveredCases<T extends AppointmentCoverageCase>(
  appointments: TrusteeAppointment[],
  cases: T[],
): T[] {
  return cases.filter(
    (c) => !isAppointmentMatch(appointments, c.courtId, c.courtDivisionCode, c.chapter),
  );
}

/**
 * Find a merge target among a trustee's existing appointments. A merge target is an active
 * appointment with the same courtId, chapter, and appointmentType -- "duplicate" here means
 * same court+chapter+type, not requiring division overlap; merging is what reconciles
 * divisions (by union), not a check that they already overlap.
 *
 * Only applies when the incoming appointment itself is active: merging a non-active
 * create/update into an existing active appointment would silently overwrite that active
 * record's data with the incoming (non-active) values instead of leaving it alone, which is
 * never the intent of a status-changing create/update.
 *
 * Shared between the frontend form (pre-merge UX feedback before ever calling the API) and
 * the backend (the authoritative enforcement point for direct API callers and for update,
 * which the frontend does not check at all). Keeping this in one place means both can never
 * drift into disagreeing about what counts as a duplicate.
 */
export function findMergeTarget(
  courtId: string,
  chapter: AppointmentChapterType,
  appointmentType: AppointmentType,
  incomingStatus: AppointmentStatus,
  existingAppointments: TrusteeAppointment[],
): TrusteeAppointment | undefined {
  if (incomingStatus !== 'active') {
    return undefined;
  }
  return existingAppointments.find(
    (appt) =>
      appt.courtId === courtId &&
      appt.chapter === chapter &&
      appt.appointmentType === appointmentType &&
      appt.status === 'active',
  );
}

export type MergedPayloadResult = {
  type: 'merged';
  targetId: string;
  payload: TrusteeAppointmentInput;
  addedDivisionCodes: string[];
};

export type MergePayloadResult = MergedPayloadResult | { type: 'created' };

/**
 * Computes the merged payload for a duplicate appointment (union of division codes), or
 * signals that no merge applies. Only the division fields are computed from `payload`;
 * every other field in the returned payload is mergeTarget's own, so the redirected
 * submission's appointedDate/status/effectiveDate/courtName/courtDivisionName can never
 * overwrite the pre-existing target record. Deliberately returns division *codes* only, not
 * human-readable division *names* -- name resolution needs a district's full division list
 * (getDivisionsForDistrict), which is a frontend-only concern with no equivalent need on the
 * backend. Frontend callers wrap this to add display names on top; see
 * user-interface/src/trustees/forms/appointmentMergeHelpers.ts.
 */
// Overloaded so a caller that already knows it has a defined mergeTarget (e.g. inside its own
// `if (mergeTarget)` check) gets the narrowed MergedPayloadResult type directly, rather than
// needing a second, structurally-unreachable `if (result.type === 'merged')` check purely to
// satisfy the discriminated union -- see backend/lib/use-cases/trustee-appointments.ts's
// createAppointment/updateAppointment for that call pattern.
export function buildMergePayload(
  mergeTarget: TrusteeAppointment,
  payload: TrusteeAppointmentInput,
): MergedPayloadResult;
export function buildMergePayload(
  mergeTarget: TrusteeAppointment | undefined,
  payload: TrusteeAppointmentInput,
): MergePayloadResult;
export function buildMergePayload(
  mergeTarget: TrusteeAppointment | undefined,
  payload: TrusteeAppointmentInput,
): MergePayloadResult {
  if (!mergeTarget) {
    return { type: 'created' };
  }

  const existingDivisions = getDivisionCodes(mergeTarget);
  const mergedDivisions = [...new Set([...existingDivisions, ...(payload.divisionCodes ?? [])])];
  const addedDivisionCodes = (payload.divisionCodes ?? []).filter(
    (code) => !existingDivisions.includes(code),
  );

  return {
    type: 'merged',
    targetId: mergeTarget.id,
    // Only the division fields are computed from the incoming payload (that's the whole
    // point of a merge); every other field comes from mergeTarget itself, not `payload`,
    // so a duplicate-merge can never clobber the target's own appointedDate/status/
    // effectiveDate/courtName/courtDivisionName with the redirected submission's values.
    payload: {
      chapter: mergeTarget.chapter,
      appointmentType: mergeTarget.appointmentType,
      courtId: mergeTarget.courtId,
      courtName: mergeTarget.courtName,
      courtDivisionName: mergeTarget.courtDivisionName,
      appointedDate: mergeTarget.appointedDate,
      status: mergeTarget.status,
      effectiveDate: mergeTarget.effectiveDate,
      divisionCodes: mergedDivisions,
      divisionCode: mergedDivisions[0],
    },
    addedDivisionCodes,
  };
}

/**
 * Per-write evidence of what a case-appointment resolution actually checked (shape per #3189's
 * checks definition); CAMS-956's openOrJoinAppointmentTask reads it to decide whether the write
 * belongs to a trustee appointment task. matchedCase and
 * matchedTrustee record that a case and a CAMS trustee were both identified; matchedTrusteeAppointment
 * records whether a single active appointment covered this case's court+division+chapter
 * (isAppointmentMatch); matchedBy names what resolved the trustee — a trustee-match pipeline
 * RESOLVE stage's name (PipelineMatch.resolvedBy), 'variation' for a fingerprint-bucket hit, or
 * 'professional-id' for a verified ACMS professional-id link (identification step 1).
 */
/** checks.matchedBy for an appointment whose trustee a data verifier resolved on an identity task. */
export const IDENTITY_TASK_MATCHED_BY = 'identity-task';

export type CaseAppointmentChecks = {
  matchedCase: boolean;
  matchedTrustee: boolean;
  matchedTrusteeAppointment: boolean;
  matchedBy: string;
  /**
   * Set on an appointment for a known trustee that came from ACMS. ACMS appointments are accepted
   * as-is, so no trustee appointment task is opened for the row even when matchedTrusteeAppointment
   * is false (which still records the honest coverage result). Absent for DXTR-sourced rows and for
   * rows whose trustee a data verifier resolved from an identity task.
   */
  acceptTrusteeAppointmentFromAcms?: true;
};

/**
 * Storage discriminator for appointment rows. CASE_APPOINTMENT_UNATTACHED is a parked row: an
 * appointment or placeholder for a case not yet in CAMS, written by the trustee-appointment sync
 * and kept until its case loads. Parked rows never appear in case or trustee views; only identity
 * tasks (via placeholders) read them.
 */
export type CaseAppointmentDocumentType = 'CASE_APPOINTMENT' | 'CASE_APPOINTMENT_UNATTACHED';

export type CaseAppointmentInput = {
  caseId: string;
  trusteeId: string;
  assignedOn: string;
  appointedDate?: string;
  unassignedOn?: string;
  dateFiled?: string;
  chapter?: CaseChapter;
  courtId?: string;
  courtDivisionCode?: string;
  closedDate?: string;
  reopenedDate?: string;
  isSurrogate?: boolean;
  variant?: string;
  checks?: CaseAppointmentChecks;
};

export type CaseAppointment = Auditable &
  Identifiable & {
    caseId: string;
    trusteeId: string;
    assignedOn: string;
    appointedDate?: string;
    unassignedOn?: string;
    dateFiled?: string;
    chapter?: CaseChapter;
    courtId?: string;
    courtDivisionCode?: string;
    closedDate?: string;
    reopenedDate?: string;
    caseStatus?: 'OPEN' | 'CLOSED';
    isSurrogate?: boolean;
    variant?: string;
    checks?: CaseAppointmentChecks;
  };

export type CaseTrusteeAppointmentHistoryItem = CaseAppointment & {
  trusteeName?: string;
};

export type CaseTrusteeAppointmentHistory = {
  current: CaseAppointment | null;
  history: CaseTrusteeAppointmentHistoryItem[];
};

export type TrusteeCaseListItem = {
  caseId: string;
  courtDivisionName: string;
  caseTitle: string;
  chapter: CaseChapter;
  dateFiled: string;
  appointedDate?: string;
  caseStatus: 'OPEN' | 'CLOSED';
};

/**
 * The case fields case sync copies onto every placed appointment row of a case. closedDate and
 * reopenedDate travel with the caseStatus they decide; a date the case does not have is removed
 * from the rows.
 */
export type CaseDenormalizedFields = {
  dateFiled: string;
  caseStatus: 'OPEN' | 'CLOSED';
  chapter: CaseChapter;
  courtDivisionCode: string;
  closedDate?: string;
  reopenedDate?: string;
};

/** One region's case-appointment source, for the Case Appointments admin page (CAMS-955 Slice 4). */
export type RegionCaseAppointmentSource = {
  regionId: string;
  regionName: string;
  source: 'ACMS' | 'DXTR';
};
