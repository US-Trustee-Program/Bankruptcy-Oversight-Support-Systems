import { describe, test, expect, vi, beforeEach } from 'vitest';
import { CaseAppointment } from '@common/cams/trustee-appointments';
import { reconcileCaseAppointments } from './reconcile-case-appointments';
import { SENTINEL_TRUSTEE_ID } from '../cases/sentinel-trustee';
import { TrusteeCaseAppointmentsRepository } from '../gateways.types';

const CASE_ID = '081-19-00001';

function appointment(override: Partial<CaseAppointment>): CaseAppointment {
  return {
    id: `id-${override.trusteeId ?? 'tr-1'}-${override.assignedOn ?? '2019-01-01'}`,
    caseId: CASE_ID,
    trusteeId: 'tr-1',
    assignedOn: '2019-01-01',
    courtId: '0208',
    courtDivisionCode: '081',
    chapter: '7',
    dateFiled: '2018-12-01',
    caseStatus: 'OPEN',
    updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
    updatedOn: '2026-01-01T00:00:00.000Z',
    ...override,
  };
}

describe('reconcileCaseAppointments', () => {
  let rows: CaseAppointment[];
  let getByCaseId: ReturnType<typeof vi.fn<TrusteeCaseAppointmentsRepository['getByCaseId']>>;
  let updateCaseAppointment: ReturnType<
    typeof vi.fn<TrusteeCaseAppointmentsRepository['updateCaseAppointment']>
  >;
  let repo: Pick<TrusteeCaseAppointmentsRepository, 'getByCaseId' | 'updateCaseAppointment'>;

  function reconcile(
    fields: Parameters<typeof reconcileCaseAppointments>[2]['fields'] = {},
    courtDatesAuthoritative = true,
  ) {
    return reconcileCaseAppointments(repo, CASE_ID, { fields, courtDatesAuthoritative });
  }

  function written(): CaseAppointment[] {
    return updateCaseAppointment.mock.calls.map(([row]) => row);
  }

  function writtenFor(trusteeId: string): CaseAppointment | undefined {
    return written().find((row) => row.trusteeId === trusteeId);
  }

  beforeEach(() => {
    rows = [];
    getByCaseId = vi.fn(async () => rows);
    updateCaseAppointment = vi.fn(async (row: CaseAppointment) => row);
    repo = { getByCaseId, updateCaseAppointment };
  });

  test('keeps the youngest open appointment open and closes an older open one the day before the next starts', async () => {
    rows = [
      appointment({ trusteeId: 'tr-c', assignedOn: '2021-03-01' }),
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01' }),
      appointment({ trusteeId: 'tr-b', assignedOn: '2020-06-15' }),
    ];

    await reconcile();

    expect(getByCaseId).toHaveBeenCalledWith(CASE_ID);
    expect(writtenFor('tr-a')?.unassignedOn).toBe('2020-06-14');
    expect(writtenFor('tr-b')?.unassignedOn).toBe('2021-02-28');
    expect(writtenFor('tr-c')).toBeUndefined();
  });

  test('never closes a same-day appointment before it starts', async () => {
    // Two trustees appointed the same day: the day before the next start would be the day before
    // this one's own start, so the close is held at its start date. Which one stays active is
    // arbitrary (the source gives no tie-breaker).
    rows = [
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01' }),
      appointment({ trusteeId: 'tr-b', assignedOn: '2019-01-01' }),
    ];

    await reconcile();

    expect(written()).toHaveLength(1);
    expect(written()[0].unassignedOn).toBe('2019-01-01');
  });

  test('closes an older open appointment against the next appointment even when that one is unassigned', async () => {
    rows = [
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01' }),
      appointment({ trusteeId: 'tr-b', assignedOn: '2020-06-15', unassignedOn: '2020-09-01' }),
      appointment({ trusteeId: 'tr-c', assignedOn: '2021-03-01' }),
    ];

    const reconciled = await reconcile();

    expect(writtenFor('tr-a')?.unassignedOn).toBe('2020-06-14');
    expect(writtenFor('tr-b')).toBeUndefined();
    expect(reconciled.find((row) => row.trusteeId === 'tr-b')?.unassignedOn).toBe('2020-09-01');
    expect(writtenFor('tr-c')).toBeUndefined();
  });

  test('never changes an unassignedOn already recorded', async () => {
    rows = [
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01', unassignedOn: '2021-12-31' }),
      appointment({ trusteeId: 'tr-b', assignedOn: '2020-06-15' }),
    ];

    await reconcile();

    expect(written()).toEqual([]);
  });

  // An unassigned appointment is by nature not active, so the youngest open one is active even
  // when an unassigned appointment started later.
  test('keeps the youngest open appointment open even when a later appointment is unassigned', async () => {
    rows = [
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01' }),
      appointment({ trusteeId: 'tr-b', assignedOn: '2020-06-15', unassignedOn: '2020-09-01' }),
    ];

    await reconcile();

    expect(written()).toEqual([]);
  });

  test('leaves placeholders and sentinel rows out of the active-trustee rule', async () => {
    rows = [
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01' }),
      appointment({ trusteeId: 'fp-1', assignedOn: '2020-06-15', isSurrogate: true }),
      appointment({ trusteeId: SENTINEL_TRUSTEE_ID, assignedOn: '2021-03-01' }),
    ];

    await reconcile();

    expect(written()).toEqual([]);
  });

  test("writes the source's court fields to every row of the case, placeholders included", async () => {
    rows = [
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01', unassignedOn: '2020-06-14' }),
      appointment({ trusteeId: 'tr-b', assignedOn: '2020-06-15' }),
      appointment({ trusteeId: 'fp-1', assignedOn: '2020-06-15', isSurrogate: true }),
    ];

    await reconcile({
      courtId: '0209',
      courtDivisionCode: '082',
      chapter: '13',
      dateFiled: '2018-12-02',
      closedDate: '2024-05-01',
    });

    expect(
      written()
        .map((row) => row.trusteeId)
        .sort(),
    ).toEqual(['fp-1', 'tr-a', 'tr-b']);
    for (const row of written()) {
      expect(row).toMatchObject({
        courtId: '0209',
        courtDivisionCode: '082',
        chapter: '13',
        dateFiled: '2018-12-02',
        closedDate: '2024-05-01',
        caseStatus: 'CLOSED',
      });
    }
  });

  // ACMS court dates are authoritative: a court date of 0 arrives as no closedDate and clears the
  // stored one (CAMS-1007).
  test('clears a stored closedDate and reopenedDate when the source is authoritative and has none', async () => {
    rows = [
      appointment({
        trusteeId: 'tr-a',
        closedDate: '2019-03-01',
        reopenedDate: '2019-02-01',
        caseStatus: 'CLOSED',
      }),
    ];

    await reconcile({}, true);

    expect(writtenFor('tr-a')).not.toHaveProperty('closedDate');
    expect(writtenFor('tr-a')).not.toHaveProperty('reopenedDate');
    expect(writtenFor('tr-a')?.caseStatus).toBe('OPEN');
  });

  // DXTR sync events carry no closedDate (toTrusteeAppointmentEvent), so they keep the stored one.
  test('keeps a stored closedDate when the source is not authoritative for court dates', async () => {
    rows = [appointment({ trusteeId: 'tr-a', closedDate: '2019-03-01', caseStatus: 'CLOSED' })];

    await reconcile({ chapter: '7' }, false);

    expect(written()).toEqual([]);
  });

  test('corrects a caseStatus that disagrees with the dates', async () => {
    rows = [appointment({ trusteeId: 'tr-a', closedDate: '2019-03-01', caseStatus: 'OPEN' })];

    await reconcile({ closedDate: '2019-03-01' });

    expect(writtenFor('tr-a')?.caseStatus).toBe('CLOSED');
  });

  test('writes a reopenedDate after the closedDate and marks the case open', async () => {
    rows = [appointment({ trusteeId: 'tr-a', closedDate: '2019-03-01', caseStatus: 'CLOSED' })];

    await reconcile({ closedDate: '2019-03-01', reopenedDate: '2019-06-01' });

    expect(writtenFor('tr-a')).toMatchObject({
      closedDate: '2019-03-01',
      reopenedDate: '2019-06-01',
      caseStatus: 'OPEN',
    });
  });

  // Parked and older rows can lack a dateFiled, and their caseStatus is left as stored.
  test('keeps the stored caseStatus of a row with no dateFiled', async () => {
    rows = [appointment({ trusteeId: 'tr-a', dateFiled: undefined, caseStatus: 'OPEN' })];

    await reconcile({ closedDate: '2019-03-01' });

    expect(writtenFor('tr-a')).toMatchObject({ closedDate: '2019-03-01', caseStatus: 'OPEN' });
  });

  test('returns every row of the case as reconciled', async () => {
    rows = [
      appointment({ trusteeId: 'tr-a', assignedOn: '2019-01-01' }),
      appointment({ trusteeId: 'tr-b', assignedOn: '2020-06-15' }),
    ];

    const reconciled = await reconcile();

    expect(reconciled.map((row) => [row.trusteeId, row.unassignedOn])).toEqual([
      ['tr-a', '2020-06-14'],
      ['tr-b', undefined],
    ]);
  });
});
