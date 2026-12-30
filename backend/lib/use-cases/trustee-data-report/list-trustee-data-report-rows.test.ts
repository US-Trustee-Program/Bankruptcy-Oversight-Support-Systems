import { vi } from 'vitest';
import factory from '../../factory';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { TrusteeDataDifference, TrusteeDataReportRun } from '@common/cams/trustee-data-report';
import { BadRequestError } from '../../common-errors/bad-request';
import { listTrusteeDataReportRows } from './list-trustee-data-report-rows';

const COMPLETED_RUN: TrusteeDataReportRun = {
  runId: 'run-1',
  status: 'completed',
  startedBy: { id: 'user-1', name: 'Test SuperUser' },
  queuedAt: '2026-11-30T10:00:00.000Z',
  finishedAt: '2026-11-30T10:05:00.000Z',
};

const PHONE_ROW: TrusteeDataDifference = {
  kind: 'field',
  camsTrusteeId: 'trustee-1',
  todIds: ['1'],
  trusteeName: 'Ann Able',
  field: 'phone',
  camsValue: '555-010-0101',
  todValue: '555-010-0199',
};

const PAGE = { offset: 0, limit: 25 };

describe('listTrusteeDataReportRows', () => {
  let context: ApplicationContext;
  let reportRepo: MockMongoRepository;

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    reportRepo = new MockMongoRepository();
    vi.spyOn(factory, 'getTrusteeDataReportRepository').mockReturnValue(reportRepo);
    vi.spyOn(reportRepo, 'readLatestCompletedRun').mockResolvedValue(COMPLETED_RUN);
  });

  test("should return a page of the latest completed run's rows in the category", async () => {
    const read = vi
      .spyOn(reportRepo, 'readDifferences')
      .mockResolvedValue({ rows: [PHONE_ROW], totalCount: 30 });

    const result = await listTrusteeDataReportRows(
      context,
      { kind: 'field', field: 'phone' },
      { offset: 25, limit: 25 },
    );

    expect(result).toEqual({
      report: { runId: 'run-1', finishedAt: '2026-11-30T10:05:00.000Z', rows: [PHONE_ROW] },
      totalCount: 30,
    });
    expect(read).toHaveBeenCalledWith(
      'run-1',
      { kind: 'field', field: 'phone' },
      { offset: 25, limit: 25 },
    );
  });

  test.each([true, false])(
    'should say whether the run compared fax numbers: %s',
    async (comparesFax) => {
      vi.spyOn(reportRepo, 'readLatestCompletedRun').mockResolvedValue({
        ...COMPLETED_RUN,
        comparesFax,
      });
      vi.spyOn(reportRepo, 'readDifferences').mockResolvedValue({ rows: [], totalCount: 0 });

      const { report } = await listTrusteeDataReportRows(context, { kind: 'field' }, PAGE);

      expect(report.comparesFax).toBe(comparesFax);
    },
  );

  test('should return no rows, not an error, when no run has completed', async () => {
    vi.spyOn(reportRepo, 'readLatestCompletedRun').mockResolvedValue(null);
    const read = vi.spyOn(reportRepo, 'readDifferences');

    const result = await listTrusteeDataReportRows(context, { kind: 'cams-only' }, PAGE);

    expect(result).toEqual({ report: { rows: [] }, totalCount: 0 });
    expect(read).not.toHaveBeenCalled();
  });

  test.each([
    ['a kind alone', { kind: 'cams-only' }, { kind: 'cams-only' }],
    [
      'TOD-only rows with no TOD status',
      { kind: 'tod-only', statusMissing: 'true' },
      { kind: 'tod-only', statusMissing: true },
    ],
    [
      'an appointment field on appointment field rows',
      { kind: 'appointment-field', field: 'status' },
      { kind: 'appointment-field', field: 'status' },
    ],
  ])('should read %s', async (_, query, category) => {
    const read = vi
      .spyOn(reportRepo, 'readDifferences')
      .mockResolvedValue({ rows: [], totalCount: 0 });

    await listTrusteeDataReportRows(context, query, PAGE);

    expect(read).toHaveBeenCalledWith('run-1', category, PAGE);
  });

  test.each([
    ['no kind', {}],
    ['an unknown kind', { kind: 'everything' }],
    ['an unknown profile field', { kind: 'field', field: 'shoeSize' }],
    ['an appointment field on profile field rows', { kind: 'field', field: 'status' }],
    ['a profile field on appointment field rows', { kind: 'appointment-field', field: 'phone' }],
    ['a field on a kind that has no fields', { kind: 'cams-only', field: 'phone' }],
    ['statusMissing on a kind other than TOD only', { kind: 'cams-only', statusMissing: 'true' }],
    ['statusMissing other than true', { kind: 'tod-only', statusMissing: 'yes' }],
  ])('should reject %s as a bad request', async (_, query) => {
    const read = vi.spyOn(reportRepo, 'readDifferences');

    await expect(listTrusteeDataReportRows(context, query, PAGE)).rejects.toBeInstanceOf(
      BadRequestError,
    );
    expect(read).not.toHaveBeenCalled();
  });
});
