import { describe, test, expect, vi, beforeEach, Mock, MockInstance } from 'vitest';
import { CaseAppointment } from '@common/cams/trustee-appointments';
import { DxtrCase } from '@common/cams/cases';
import MockData from '@common/cams/test-utilities/mock-data';
import { attachParkedCaseAppointments } from './attach-parked-case-appointments';
import * as reconcileModule from './reconcile-case-appointments';
import { TrusteeCaseAppointmentsRepository } from '../gateways.types';

type Repo = TrusteeCaseAppointmentsRepository;

/**
 * The repository methods attachParkedCaseAppointments takes. getByCaseId and updateCaseAppointment
 * are only passed on to reconcile, which these tests spy on.
 */
type FakeRepo = {
  getParkedByCaseId: Mock<Repo['getParkedByCaseId']>;
  upsert: Mock<Repo['upsert']>;
  delete: Mock<Repo['delete']>;
  getByCaseId: Mock<Repo['getByCaseId']>;
  updateCaseAppointment: Mock<Repo['updateCaseAppointment']>;
};

const CASE_ID = '081-19-00001';

function parked(override: Partial<CaseAppointment>): CaseAppointment {
  return {
    id: `parked-${override.trusteeId ?? 'tr-1'}-${override.assignedOn ?? '2019-01-01'}`,
    caseId: CASE_ID,
    trusteeId: 'tr-1',
    assignedOn: '2019-01-01',
    appointedDate: '2019-01-01',
    courtId: '9999',
    courtDivisionCode: '999',
    chapter: '11',
    dateFiled: '2010-01-01',
    closedDate: '2011-01-01',
    caseStatus: 'CLOSED',
    updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
    updatedOn: '2026-01-01T00:00:00.000Z',
    createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
    createdOn: '2026-01-01T00:00:00.000Z',
    ...override,
  };
}

function loadedCase(override: Partial<DxtrCase> = {}): DxtrCase {
  return MockData.getDxtrCase({
    override: {
      caseId: CASE_ID,
      courtId: '0208',
      courtDivisionCode: '081',
      chapter: '7',
      dateFiled: '2018-12-01',
      closedDate: undefined,
      reopenedDate: undefined,
      ...override,
    },
  });
}

describe('attachParkedCaseAppointments', () => {
  let parkedRows: CaseAppointment[];
  let calls: string[];
  let repo: FakeRepo;
  let reconcileSpy: MockInstance<typeof reconcileModule.reconcileCaseAppointments>;

  function attach(bCase: DxtrCase = loadedCase()) {
    return attachParkedCaseAppointments(repo, bCase);
  }

  function upserted() {
    return repo.upsert.mock.calls;
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    parkedRows = [];
    calls = [];
    repo = {
      getParkedByCaseId: vi.fn(async () => parkedRows),
      upsert: vi.fn(async (row) => {
        calls.push(`upsert:${row.trusteeId}`);
        return parked(row);
      }),
      delete: vi.fn(async (row) => {
        calls.push(`delete:${row.id}`);
      }),
      getByCaseId: vi.fn(async () => []),
      updateCaseAppointment: vi.fn(),
    };
    reconcileSpy = vi
      .spyOn(reconcileModule, 'reconcileCaseAppointments')
      .mockImplementation(async () => {
        calls.push('reconcile');
        return [];
      });
  });

  test("reads the case's parked rows by caseId", async () => {
    await attach();

    expect(repo.getParkedByCaseId).toHaveBeenCalledWith(CASE_ID);
  });

  test('writes nothing and returns 0 when the case has no parked rows', async () => {
    const attached = await attach();

    expect(attached).toBe(0);
    expect(repo.upsert).not.toHaveBeenCalled();
    expect(repo.delete).not.toHaveBeenCalled();
    expect(reconcileSpy).not.toHaveBeenCalled();
  });

  test('writes each parked row as a placed row with the loaded case court fields', async () => {
    parkedRows = [parked({ trusteeId: 'tr-a' })];

    const attached = await attach(loadedCase({ reopenedDate: '2020-01-01' }));

    expect(attached).toBe(1);
    const [[input, documentType]] = upserted();
    expect(documentType).toBe('CASE_APPOINTMENT');
    expect(input).toEqual(
      expect.objectContaining({
        caseId: CASE_ID,
        trusteeId: 'tr-a',
        assignedOn: '2019-01-01',
        appointedDate: '2019-01-01',
        courtId: '0208',
        courtDivisionCode: '081',
        chapter: '7',
        dateFiled: '2018-12-01',
        reopenedDate: '2020-01-01',
      }),
    );
  });

  test('drops a court date the loaded case does not have', async () => {
    parkedRows = [parked({ closedDate: '2011-01-01' })];

    await attach(loadedCase({ closedDate: undefined }));

    const [[input]] = upserted();
    expect(input).not.toHaveProperty('closedDate');
  });

  test('does not carry the parked row id, documentType, status or audit fields into the placed row', async () => {
    parkedRows = [parked({})];

    await attach();

    const [[input]] = upserted();
    for (const field of [
      'id',
      'documentType',
      'caseStatus',
      'updatedBy',
      'updatedOn',
      'createdBy',
      'createdOn',
    ]) {
      expect(input).not.toHaveProperty(field);
    }
  });

  test('keeps the parked row disposition, placeholder fields and checks', async () => {
    const checks = {
      matchedCase: true,
      matchedTrustee: true,
      matchedTrusteeAppointment: false,
      matchedBy: 'variation',
    };
    parkedRows = [
      parked({
        trusteeId: 'fp-1',
        unassignedOn: '2019-06-30',
        isSurrogate: true,
        variant: 'DXTR',
        checks,
      }),
    ];

    await attach();

    const [[input]] = upserted();
    expect(input).toEqual(
      expect.objectContaining({
        unassignedOn: '2019-06-30',
        isSurrogate: true,
        variant: 'DXTR',
        checks,
      }),
    );
  });

  test('omits appointedDate from the placed row when the parked row has none', async () => {
    parkedRows = [parked({ appointedDate: undefined })];

    await attach();

    const [[input]] = upserted();
    expect(input).not.toHaveProperty('appointedDate');
  });

  test('reconciles the case with the loaded case court dates as authoritative', async () => {
    parkedRows = [parked({})];

    await attach(loadedCase({ closedDate: '2024-05-01' }));

    expect(reconcileSpy).toHaveBeenCalledWith(repo, CASE_ID, {
      fields: {
        courtId: '0208',
        courtDivisionCode: '081',
        chapter: '7',
        dateFiled: '2018-12-01',
        closedDate: '2024-05-01',
      },
      courtDatesAuthoritative: true,
    });
  });

  test('deletes each parked row from both partitions only after every placed row is written and reconciled', async () => {
    const first = parked({ trusteeId: 'tr-a', assignedOn: '2019-01-01' });
    const second = parked({ trusteeId: 'tr-b', assignedOn: '2020-01-01' });
    parkedRows = [first, second];

    await attach();

    const reconcileAt = calls.indexOf('reconcile');
    const upsertsAt = calls.flatMap((call, i) => (call.startsWith('upsert:') ? [i] : []));
    const deletesAt = calls.flatMap((call, i) => (call.startsWith('delete:') ? [i] : []));
    expect(upsertsAt).toHaveLength(2);
    expect(deletesAt).toHaveLength(2);
    expect(Math.max(...upsertsAt)).toBeLessThan(reconcileAt);
    expect(Math.min(...deletesAt)).toBeGreaterThan(reconcileAt);
    expect(repo.delete).toHaveBeenCalledWith(first);
    expect(repo.delete).toHaveBeenCalledWith(second);
  });

  test('leaves every parked row in place when a write fails, so the next case load retries', async () => {
    parkedRows = [parked({})];
    repo.upsert.mockRejectedValueOnce(new Error('write failed'));

    await expect(attach()).rejects.toThrow('write failed');

    expect(repo.delete).not.toHaveBeenCalled();
  });

  test('leaves every parked row in place when a later write fails after an earlier one succeeded', async () => {
    parkedRows = [parked({ trusteeId: 'tr-a' }), parked({ trusteeId: 'tr-b' })];
    repo.upsert
      .mockImplementationOnce(async (row) => parked(row))
      .mockRejectedValueOnce(new Error('write failed'));

    await expect(attach()).rejects.toThrow('write failed');

    expect(repo.upsert).toHaveBeenCalledTimes(2);
    expect(reconcileSpy).not.toHaveBeenCalled();
    expect(repo.delete).not.toHaveBeenCalled();
  });

  test('leaves every parked row in place when reconciling fails', async () => {
    parkedRows = [parked({})];
    reconcileSpy.mockRejectedValueOnce(new Error('reconcile failed'));

    await expect(attach()).rejects.toThrow('reconcile failed');

    expect(repo.delete).not.toHaveBeenCalled();
  });
});
