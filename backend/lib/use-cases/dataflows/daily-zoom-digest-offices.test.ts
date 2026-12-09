import MockData from '@common/cams/test-utilities/mock-data';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import { mapDivisionCodeToUstpOffice } from '@common/cams/offices';
import { deriveOfficesAndChapters } from './daily-zoom-digest-offices';

const officesByDivision = mapDivisionCodeToUstpOffice(MOCKED_USTP_OFFICES_ARRAY);

function appointment(
  divisionCode: string,
  override: Parameters<typeof MockData.getTrusteeAppointment>[0] = {},
) {
  return MockData.getTrusteeAppointment({
    divisionCode,
    divisionCodes: [divisionCode],
    ...override,
  });
}

describe('deriveOfficesAndChapters', () => {
  test('lists each office of the active appointments as "Name (Region N)"', () => {
    const result = deriveOfficesAndChapters(
      [appointment('081'), appointment('111', { chapter: '13', appointmentType: 'standing' })],
      officesByDivision,
    );

    expect(result.offices).toEqual(['Manhattan (Region 2)', 'Wilmington (Region 3)']);
  });

  test('lists an office once when several appointments belong to it', () => {
    const result = deriveOfficesAndChapters(
      [appointment('081'), appointment('087')],
      officesByDivision,
    );

    expect(result.offices).toEqual(['Manhattan (Region 2)']);
  });

  test('orders offices by region, then by office name', () => {
    const result = deriveOfficesAndChapters(
      [appointment('111'), appointment('091'), appointment('081')],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      'Buffalo (Region 2)',
      'Manhattan (Region 2)',
      'Wilmington (Region 3)',
    ]);
  });

  test('orders regions numerically', () => {
    const result = deriveOfficesAndChapters(
      [appointment('812'), appointment('081')],
      officesByDivision,
    );

    expect(result.offices).toEqual(['Manhattan (Region 2)', 'Seattle (Region 18)']);
  });

  test('ignores appointments that are not active, for offices and chapters', () => {
    const result = deriveOfficesAndChapters(
      [
        appointment('081', { chapter: '7' }),
        appointment('111', { chapter: '13', appointmentType: 'standing', status: 'resigned' }),
        appointment('999', { chapter: '12', appointmentType: 'standing', status: 'terminated' }),
      ],
      officesByDivision,
    );

    expect(result.offices).toEqual(['Manhattan (Region 2)']);
    expect(result.chapters).toEqual(['7']);
    expect(result.unmappedDivisionCodes).toEqual([]);
  });

  test('gives no offices and no chapters when there are no appointments', () => {
    expect(deriveOfficesAndChapters([], officesByDivision)).toEqual({
      offices: [],
      chapters: [],
      unmappedDivisionCodes: [],
    });
  });

  test('reports division codes with no office and still lists the offices that map', () => {
    const result = deriveOfficesAndChapters(
      [appointment('999'), appointment('081'), appointment('999')],
      officesByDivision,
    );

    expect(result.offices).toEqual(['Manhattan (Region 2)']);
    expect(result.unmappedDivisionCodes).toEqual(['999']);
  });

  test('lists chapters even when no active appointment maps to an office', () => {
    const result = deriveOfficesAndChapters([appointment('999')], officesByDivision);

    expect(result.offices).toEqual([]);
    expect(result.chapters).toEqual(['7']);
  });

  test('uses divisionCodes rather than the deprecated divisionCode when both are set', () => {
    const result = deriveOfficesAndChapters(
      [MockData.getTrusteeAppointment({ divisionCode: '091', divisionCodes: ['081', '111'] })],
      officesByDivision,
    );

    expect(result.offices).toEqual(['Manhattan (Region 2)', 'Wilmington (Region 3)']);
  });

  test('falls back to the deprecated divisionCode when divisionCodes is absent', () => {
    const result = deriveOfficesAndChapters(
      [MockData.getTrusteeAppointment({ divisionCode: '111', divisionCodes: undefined })],
      officesByDivision,
    );

    expect(result.offices).toEqual(['Wilmington (Region 3)']);
  });

  test('treats an empty divisionCodes list as no divisions', () => {
    const result = deriveOfficesAndChapters(
      [MockData.getTrusteeAppointment({ divisionCode: '111', divisionCodes: [] })],
      officesByDivision,
    );

    expect(result.offices).toEqual([]);
    expect(result.unmappedDivisionCodes).toEqual([]);
  });

  test('lists distinct chapters in the order 7, 11, 11 Subchapter V, 12, 13', () => {
    const result = deriveOfficesAndChapters(
      [
        appointment('081', { chapter: '13', appointmentType: 'standing' }),
        appointment('081', { chapter: '12', appointmentType: 'standing' }),
        appointment('081', { chapter: '11-subchapter-v', appointmentType: 'pool' }),
        appointment('081', { chapter: '11', appointmentType: 'case-by-case' }),
        appointment('081', { chapter: '7', appointmentType: 'panel' }),
        appointment('087', { chapter: '7', appointmentType: 'elected' }),
      ],
      officesByDivision,
    );

    expect(result.chapters).toEqual(['7', '11', '11-subchapter-v', '12', '13']);
  });
});
