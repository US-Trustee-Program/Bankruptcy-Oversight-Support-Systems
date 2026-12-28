import { CaseChapter, DxtrCase } from '@common/cams/cases';
import { CaseAppointment, CaseAppointmentInput } from '@common/cams/trustee-appointments';
import { TrusteeCaseAppointmentsRepository } from '../gateways.types';
import { CourtFieldUpdate, reconcileCaseAppointments } from './reconcile-case-appointments';

function courtFieldsFrom(loadedCase: DxtrCase): CourtFieldUpdate['fields'] {
  return {
    courtId: loadedCase.courtId,
    courtDivisionCode: loadedCase.courtDivisionCode,
    chapter: loadedCase.chapter as CaseChapter,
    dateFiled: loadedCase.dateFiled,
    ...(loadedCase.closedDate ? { closedDate: loadedCase.closedDate } : {}),
    ...(loadedCase.reopenedDate ? { reopenedDate: loadedCase.reopenedDate } : {}),
  };
}

/** The parked row's appointment, with every court field taken from the loaded case. */
function toPlacedInput(
  row: CaseAppointment,
  courtFields: CourtFieldUpdate['fields'],
): CaseAppointmentInput {
  const { caseId, trusteeId, assignedOn, appointedDate, unassignedOn, isSurrogate, variant } = row;
  return {
    caseId,
    trusteeId,
    assignedOn,
    ...(appointedDate ? { appointedDate } : {}),
    ...(unassignedOn ? { unassignedOn } : {}),
    ...(isSurrogate ? { isSurrogate } : {}),
    ...(variant ? { variant } : {}),
    ...(row.checks ? { checks: row.checks } : {}),
    ...courtFields,
  };
}

/**
 * Attaches a case's parked appointment rows (CASE_APPOINTMENT_UNATTACHED) once the case is in
 * CAMS. Each parked row is written as a placed row with the loaded case's court fields, then the
 * whole case is reconciled (court fields, caseStatus and the active-trustee rule; see
 * reconcileCaseAppointments), and only then are the parked rows deleted from both partitions. A
 * failure before the deletes leaves every parked row in place, so the next load of the case
 * retries; the placed writes are natural-key upserts and safe to repeat. Every read and write
 * carries its partition key: the parked rows are read by caseId, and each write and delete names
 * caseId and trusteeId. Returns the number of parked rows attached.
 */
export async function attachParkedCaseAppointments(
  appointmentsRepo: Pick<
    TrusteeCaseAppointmentsRepository,
    'getParkedByCaseId' | 'upsert' | 'delete' | 'getByCaseId' | 'updateCaseAppointment'
  >,
  loadedCase: DxtrCase,
): Promise<number> {
  const parkedRows = await appointmentsRepo.getParkedByCaseId(loadedCase.caseId);
  if (parkedRows.length === 0) return 0;

  const fields = courtFieldsFrom(loadedCase);
  for (const row of parkedRows) {
    await appointmentsRepo.upsert(toPlacedInput(row, fields), 'CASE_APPOINTMENT');
  }
  await reconcileCaseAppointments(appointmentsRepo, loadedCase.caseId, {
    fields,
    courtDatesAuthoritative: true,
  });
  for (const row of parkedRows) {
    await appointmentsRepo.delete(row);
  }
  return parkedRows.length;
}
