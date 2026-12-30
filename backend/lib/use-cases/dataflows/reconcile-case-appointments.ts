import DateHelper from '@common/date-helper';
import { isCaseClosed } from '@common/cams/cases';
import { CaseAppointment } from '@common/cams/trustee-appointments';
import { TrusteeCaseAppointmentsRepository } from '../gateways.types';
import { SENTINEL_TRUSTEE_ID } from '../cases/sentinel-trustee';

/** The case-level court fields every appointment row of a case records. */
type CaseCourtFields = Pick<
  CaseAppointment,
  'courtId' | 'courtDivisionCode' | 'chapter' | 'dateFiled' | 'closedDate' | 'reopenedDate'
>;

export type CourtFieldUpdate = {
  fields: Partial<CaseCourtFields>;
  /**
   * True when the source's closedDate and reopenedDate are the case's whole story, so a date the
   * source does not give is cleared (ACMS, where a court date of 0 means none). False when the
   * source never carries them, so the stored dates are kept (DXTR sync events).
   */
  courtDatesAuthoritative: boolean;
};

const COMPARED_FIELDS = [
  'courtId',
  'courtDivisionCode',
  'chapter',
  'dateFiled',
  'closedDate',
  'reopenedDate',
  'caseStatus',
  'unassignedOn',
] as const;

function isRealAppointment(row: CaseAppointment): boolean {
  return !row.isSurrogate && row.trusteeId !== SENTINEL_TRUSTEE_ID;
}

function withCourtFields(row: CaseAppointment, update: CourtFieldUpdate): CaseAppointment {
  const { fields, courtDatesAuthoritative } = update;
  const next: CaseAppointment = { ...row };
  for (const field of ['courtId', 'courtDivisionCode', 'chapter', 'dateFiled'] as const) {
    if (fields[field] !== undefined) Object.assign(next, { [field]: fields[field] });
  }
  for (const field of ['closedDate', 'reopenedDate'] as const) {
    if (fields[field] !== undefined) {
      next[field] = fields[field];
    } else if (courtDatesAuthoritative) {
      delete next[field];
    }
  }
  if (next.dateFiled) next.caseStatus = isCaseClosed(next) ? 'CLOSED' : 'OPEN';
  return next;
}

/**
 * The active-trustee rule: an appointment with an unassignedOn is inactive, and of the real
 * appointments without one, the youngest by assignedOn is active. Every other open appointment is
 * closed the day before the next appointment (in assignedOn order) starts, but never before its
 * own start: a same-day pair closes on that day. A recorded unassignedOn is never changed. Placeholders and sentinel rows take no part.
 */
function withActiveTrusteeRule(rows: CaseAppointment[]): CaseAppointment[] {
  const real = rows
    .filter(isRealAppointment)
    .sort((a, b) => a.assignedOn.localeCompare(b.assignedOn));
  const youngestOpen = real.filter((row) => !row.unassignedOn).at(-1);
  const closedOn = new Map<CaseAppointment, string>();
  // An open row other than the youngest open one sorts before it, so a next row always exists.
  real.forEach((row, index) => {
    if (row.unassignedOn || row === youngestOpen) return;
    const dayBefore = DateHelper.subtractDays(real[index + 1].assignedOn, 1);
    const start = row.assignedOn.slice(0, 10);
    closedOn.set(row, dayBefore < start ? start : dayBefore);
  });
  return rows.map((row) => (closedOn.has(row) ? { ...row, unassignedOn: closedOn.get(row) } : row));
}

function hasChanged(before: CaseAppointment, after: CaseAppointment): boolean {
  return COMPARED_FIELDS.some((field) => before[field] !== after[field]);
}

/**
 * Brings every placed appointment row of a case in line with the source's court fields and the
 * active-trustee rule, writing only the rows that changed (both partitions, by id, caseId and
 * trusteeId). Reads the case partition by caseId only. Returns every row as reconciled, so a
 * caller can read back what a row it just wrote ended up with.
 */
export async function reconcileCaseAppointments(
  appointmentsRepo: Pick<
    TrusteeCaseAppointmentsRepository,
    'getByCaseId' | 'updateCaseAppointment'
  >,
  caseId: string,
  update: CourtFieldUpdate,
): Promise<CaseAppointment[]> {
  const stored = await appointmentsRepo.getByCaseId(caseId);
  const reconciled = withActiveTrusteeRule(stored.map((row) => withCourtFields(row, update)));
  for (let i = 0; i < stored.length; i++) {
    if (hasChanged(stored[i], reconciled[i])) {
      await appointmentsRepo.updateCaseAppointment(reconciled[i]);
    }
  }
  return reconciled;
}
