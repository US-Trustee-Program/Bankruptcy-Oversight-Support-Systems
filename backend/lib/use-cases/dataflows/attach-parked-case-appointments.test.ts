import { describe, test, expect, vi, beforeEach } from 'vitest';
import { CaseAppointment } from '@common/cams/trustee-appointments';
import { DxtrCase } from '@common/cams/cases';
import MockData from '@common/cams/test-utilities/mock-data';
import { attachParkedCaseAppointments } from './attach-parked-case-appointments';
import * as reconcileModule from './reconcile-case-appointments';
import { TrusteeCaseAppointmentsRepository } from '../gateways.types';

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
  let repo: {
    getParkedByCaseId: ReturnType<typeof vi.fn>;
    upsert: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let reconcileSpy;

  function attach(bCase: DxtrCase = loadedCase()) {
    return attachParkedCaseAppointments(
      repo as unknown as TrusteeCaseAppointmentsRepository,
      bCase,
    );
  }

  function upserted(): Array<[Record<string, unknown>, string | undefined]> {
    return repo.upsert.mock.calls as Array<[Record<string, unknown>, string | undefined]>;
  }

  beforeEach(() => {
    parkedRows = [];
    calls = [];
    repo = {
      getParkedByCaseId: vi.fn(async () => parkedRows),
      upsert: vi.fn(async (row) => {
        calls.push(`upsert:${row.trusteeId}`);
        return row;
      }),
      delete: vi.fn(async (row) => {
        calls.push(`delete:${row.id}`);
      }),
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

  test('keeps the parked row disposition and placeholder fields', async () => {
    parkedRows = [
      parked({
        trusteeId: 'fp-1',
        unassignedOn: '2019-06-30',
        isSurrogate: true,
        variant: 'DXTR',
      } as Partial<CaseAppointment>),
    ];

    await attach();

    const [[input]] = upserted();
    expect(input).toEqual(
      expect.objectContaining({ unassignedOn: '2019-06-30', isSurrogate: true, variant: 'DXTR' }),
    );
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

    expect(calls).toEqual([
      'upsert:tr-a',
      'upsert:tr-b',
      'reconcile',
      `delete:${first.id}`,
      `delete:${second.id}`,
    ]);
    expect(repo.delete).toHaveBeenCalledWith(first);
    expect(repo.delete).toHaveBeenCalledWith(second);
  });

  test('leaves every parked row in place when a write fails, so the next case load retries', async () => {
    parkedRows = [parked({})];
    repo.upsert.mockRejectedValueOnce(new Error('write failed'));

    await expect(attach()).rejects.toThrow('write failed');

    expect(repo.delete).not.toHaveBeenCalled();
  });
});
