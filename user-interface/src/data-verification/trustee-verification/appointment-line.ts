import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { CourtDivisionDetails } from '@common/cams/courts';
import { formatChapterType } from '@common/cams/trustees';
import { formatAppointmentStatus } from '@common/cams/trustee-appointments';

/**
 * Prefers the courts list's own courtName (kept current) over the appointment record's own
 * courtName/courtId (a point-in-time snapshot that can go stale), falling back down the chain
 * when the courts list has no match. Example: "Eastern District of New York (Manhattan): Chap 7
 * - Active".
 *
 * @param appointment - The trustee's stored appointment record.
 * @param courts - The current court divisions list, preferred over the appointment's own snapshot.
 * @returns A single display line combining court, division, chapter, and status.
 */
export function formatAppointmentLine(
  appointment: TrusteeAppointment,
  courts: CourtDivisionDetails[],
): string {
  const courtName =
    courts.find((c) => c.courtId === appointment.courtId)?.courtName ??
    appointment.courtName ??
    appointment.courtId;
  const division = appointment.courtDivisionName ? ` (${appointment.courtDivisionName})` : '';
  return `${courtName}${division}: Chap ${formatChapterType(appointment.chapter)} - ${formatAppointmentStatus(appointment.status)}`;
}
