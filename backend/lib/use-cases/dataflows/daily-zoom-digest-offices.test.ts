import MockData from '@common/cams/test-utilities/mock-data';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import { mapDivisionCodeToUstpOffice } from '@common/cams/offices';
import { deriveOfficesAndChapters } from './daily-zoom-digest-offices';

const officesByDivision = mapDivisionCodeToUstpOffice(MOCKED_USTP_OFFICES_ARRAY);

function appointment(
  divisionCode: string,
  override: Parameters<typeof MockData.getTrusteeAppointment>[0] = {},
) {
  return day(
    MockData.getTrusteeAppointment({
      divisionCode,
      divisionCodes: [divisionCode],
      ...override,
    }),
  );
}

/** An appointment with no change that day. */
function day(endOfDay: ReturnType<typeof MockData.getTrusteeAppointment>) {
  return { endOfDay, changedBy: [] };
}

describe('deriveOfficesAndChapters', () => {
  test('lists each office of the active appointments as "Name (Region N)" with its district', () => {
    const result = deriveOfficesAndChapters(
      [appointment('081'), appointment('111', { chapter: '13', appointmentType: 'standing' })],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
      { office: 'Wilmington (Region 3)', district: 'District of Delaware' },
    ]);
  });

  test('lists an office and district once when several appointments belong to it', () => {
    const result = deriveOfficesAndChapters(
      [appointment('081'), appointment('087')],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
    ]);
  });

  test('orders offices by region, then by office name', () => {
    const result = deriveOfficesAndChapters(
      [appointment('111'), appointment('091'), appointment('081')],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { office: 'Buffalo (Region 2)', district: 'Western District of New York' },
      { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
      { office: 'Wilmington (Region 3)', district: 'District of Delaware' },
    ]);
  });

  test('orders regions numerically', () => {
    const result = deriveOfficesAndChapters(
      [appointment('812'), appointment('081')],
      officesByDivision,
    );

    expect(result.offices.map((pair) => pair.office)).toEqual([
      'Manhattan (Region 2)',
      'Seattle (Region 18)',
    ]);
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

    expect(result.offices).toEqual([
      { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
    ]);
    expect(result.chapters).toEqual(['7']);
    expect(result.unmappedDivisionCodes).toEqual([]);
  });

  test('gives no offices and no chapters when there are no appointments', () => {
    expect(deriveOfficesAndChapters([], officesByDivision)).toEqual({
      offices: [],
      chapters: [],
      appointments: [],
      unmappedDivisionCodes: [],
    });
  });

  test('reports division codes with no office and still lists the offices that map', () => {
    const result = deriveOfficesAndChapters(
      [appointment('999'), appointment('081'), appointment('999')],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
      { district: 'Southern District of New York' },
    ]);
    expect(result.unmappedDivisionCodes).toEqual(['999']);
  });

  test('lists chapters even when no active appointment maps to an office', () => {
    const result = deriveOfficesAndChapters([appointment('999')], officesByDivision);

    expect(result.offices).toEqual([{ district: 'Southern District of New York' }]);
    expect(result.chapters).toEqual(['7']);
  });

  test('uses divisionCodes rather than the deprecated divisionCode when both are set', () => {
    const result = deriveOfficesAndChapters(
      [day(MockData.getTrusteeAppointment({ divisionCode: '091', divisionCodes: ['081', '111'] }))],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
      { office: 'Wilmington (Region 3)', district: 'District of Delaware' },
    ]);
  });

  test('falls back to the deprecated divisionCode when divisionCodes is absent', () => {
    const result = deriveOfficesAndChapters(
      [day(MockData.getTrusteeAppointment({ divisionCode: '111', divisionCodes: undefined }))],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { office: 'Wilmington (Region 3)', district: 'District of Delaware' },
    ]);
  });

  test('treats an empty divisionCodes list as no divisions', () => {
    const result = deriveOfficesAndChapters(
      [day(MockData.getTrusteeAppointment({ divisionCode: '111', divisionCodes: [] }))],
      officesByDivision,
    );

    expect(result.offices).toEqual([]);
    expect(result.unmappedDivisionCodes).toEqual([]);
  });

  test('names the district from the office data before the appointment', () => {
    const result = deriveOfficesAndChapters(
      [appointment('111', { courtName: 'Old Court Name' })],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { office: 'Wilmington (Region 3)', district: 'District of Delaware' },
    ]);
  });

  test('names the district of an unmapped division from the appointment, then its court id', () => {
    const result = deriveOfficesAndChapters(
      [
        appointment('998', { courtName: 'District of the Virgin Islands' }),
        appointment('999', { courtName: undefined, courtId: '0391' }),
      ],
      officesByDivision,
    );

    expect(result.offices).toEqual([
      { district: '0391' },
      { district: 'District of the Virgin Islands' },
    ]);
  });

  test('lists unknown offices after the known ones', () => {
    const result = deriveOfficesAndChapters(
      [appointment('999'), appointment('111')],
      officesByDivision,
    );

    expect(result.offices.map((pair) => pair.office)).toEqual(['Wilmington (Region 3)', undefined]);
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

  describe('appointment blocks', () => {
    test('describes each active appointment with its seven items, none changed', () => {
      const result = deriveOfficesAndChapters(
        [
          appointment('081', {
            chapter: '11-subchapter-v',
            appointmentType: 'pool',
            appointedDate: '2024-03-01',
            effectiveDate: '2025-06-15T00:00:00.000Z',
          }),
        ],
        officesByDivision,
      );

      expect(result.appointments).toEqual([
        {
          district: 'Southern District of New York',
          divisions: 'Manhattan',
          chapter: '11 Subchapter V',
          items: [
            { label: 'District', current: 'Southern District of New York' },
            { label: 'Division(s)', current: 'Manhattan' },
            { label: 'Chapter', current: '11 Subchapter V' },
            { label: 'Type', current: 'Pool' },
            { label: 'Appt. Date', current: '03/01/2024' },
            { label: 'Status', current: 'Active' },
            { label: 'Status Effective Date', current: '06/15/2025' },
          ],
          changedBy: [],
          added: false,
        },
      ]);
    });

    test('names every division of an appointment, in division code order', () => {
      const result = deriveOfficesAndChapters(
        [day(MockData.getTrusteeAppointment({ divisionCodes: ['087', '081'] }))],
        officesByDivision,
      );

      expect(result.appointments[0].divisions).toBe('Manhattan, White Plains');
    });

    test('shows the code of a division with no office, and the district from the appointment', () => {
      const result = deriveOfficesAndChapters(
        [appointment('999', { courtName: 'District of the Virgin Islands' })],
        officesByDivision,
      );

      expect(result.appointments[0]).toEqual(
        expect.objectContaining({ district: 'District of the Virgin Islands', divisions: '999' }),
      );
    });

    test('orders blocks by region, office, district, then chapter, and leaves out inactive ones', () => {
      const result = deriveOfficesAndChapters(
        [
          appointment('111', { chapter: '13', appointmentType: 'standing' }),
          appointment('081', { chapter: '11-subchapter-v', appointmentType: 'pool' }),
          appointment('081', { chapter: '7', appointmentType: 'panel', status: 'resigned' }),
          appointment('091', { chapter: '7', appointmentType: 'panel' }),
          appointment('081', { chapter: '7', appointmentType: 'panel' }),
        ],
        officesByDivision,
      );

      expect(result.appointments.map((block) => `${block.divisions} ${block.chapter}`)).toEqual([
        'Buffalo 7',
        'Manhattan 7',
        'Manhattan 11 Subchapter V',
        'Delaware 13',
      ]);
    });
  });
});
