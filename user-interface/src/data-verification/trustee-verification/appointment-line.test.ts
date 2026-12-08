import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { CourtDivisionDetails } from '@common/cams/courts';
import MockData from '@common/cams/test-utilities/mock-data';
import { formatAppointmentLine } from './appointment-line';

const courts: CourtDivisionDetails[] = [
  {
    courtId: '0208',
    courtDivisionCode: '0208',
    courtName: 'Southern District of New York',
    courtDivisionName: 'Manhattan',
  } as CourtDivisionDetails,
];

function appointment(override: Partial<TrusteeAppointment> = {}): TrusteeAppointment {
  return MockData.getTrusteeAppointment({
    courtId: '0208',
    courtDivisionName: 'Manhattan',
    chapter: '7',
    status: 'active',
    ...override,
  });
}

describe('formatAppointmentLine', () => {
  test('uses the courts list courtName when the appointment carries no courtName of its own', () => {
    const line = formatAppointmentLine(appointment({ courtName: undefined }), courts);

    expect(line).toBe('Southern District of New York (Manhattan): Chap 7 - Active');
  });

  test('prefers the courts list courtName over a stale appointment-supplied courtName', () => {
    const line = formatAppointmentLine(
      appointment({ courtName: 'Stale Appointment-Supplied Name' }),
      courts,
    );

    expect(line).toContain('Southern District of New York');
    expect(line).not.toContain('Stale Appointment-Supplied Name');
  });

  test('falls back to the appointment courtName when the courts list has no match for courtId', () => {
    const line = formatAppointmentLine(
      appointment({ courtId: 'no-such-court', courtName: 'Appointment-Supplied Court Name' }),
      courts,
    );

    expect(line).toContain('Appointment-Supplied Court Name');
  });

  test('falls all the way back to the bare courtId when neither the courts list nor courtName has a match', () => {
    const line = formatAppointmentLine(
      appointment({ courtId: 'no-such-court', courtName: undefined }),
      courts,
    );

    expect(line).toBe('no-such-court (Manhattan): Chap 7 - Active');
  });

  test('omits the division parenthetical when the appointment has no courtDivisionName', () => {
    const line = formatAppointmentLine(appointment({ courtDivisionName: undefined }), courts);

    expect(line).toMatch(/Southern District of New York: Chap/);
    expect(line).not.toMatch(/Southern District of New York \(/);
  });
});
