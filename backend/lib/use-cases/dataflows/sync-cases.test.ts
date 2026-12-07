import { vi } from 'vitest';
import SyncCases from './sync-cases';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { CasesSyncState, LegacyCasesSyncState } from '../gateways.types';
import { CasesLocalGateway } from '../../adapters/gateways/cases.local.gateway';
import MockData from '@common/cams/test-utilities/mock-data';
import { ApplicationContext } from '../../adapters/types/basic';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import { GatewayTimeoutError } from '../../common-errors/gateway-timeout';
import { NotFoundError } from '../../common-errors/not-found-error';

describe('getCaseIds tests', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    context = await createMockApplicationContext({
      env: { CASES_SYNC_REREAD_HOURS: '24' },
    });
  });

  const validSyncState: CasesSyncState = {
    documentType: 'CASES_SYNC_STATE',
    lastCasesSyncDate: '2025-01-01',
    lastTransactionsSyncDate: '2025-01-01',
  };

  const failSyncStateRead = (error: Error) => {
    vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(error);
  };

  const failCasesGateway = (error: Error) => {
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(validSyncState);
    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockRejectedValue(error);
  };

  test.each([
    {
      source: 'sync state read',
      failSource: failSyncStateRead,
      description: 'a NotFoundError',
      error: new NotFoundError('SYNC-CASES'),
    },
    {
      source: 'sync state read',
      failSource: failSyncStateRead,
      description: 'a transient 429',
      error: new TooManyRequestsError('SYNC-CASES'),
    },
    {
      source: 'cases gateway',
      failSource: failCasesGateway,
      description: 'a non-transient error',
      error: new Error('DXTR query failed'),
    },
    {
      source: 'cases gateway',
      failSource: failCasesGateway,
      description: 'a gateway timeout',
      error: new GatewayTimeoutError('SYNC-CASES'),
    },
  ])('should reject with $description from the $source', async ({ failSource, error }) => {
    failSource(error);

    await expect(SyncCases.getCaseIds(context)).rejects.toBe(error);
  });

  test('should resolve with no events and the gateway sync dates when the gateway finds no changed cases', async () => {
    const latestCasesSyncDate = '2025-02-11T10:30:00.124Z';
    const latestTransactionsSyncDate = '2025-02-11T12:45:00.789Z';
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(validSyncState);
    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds: [],
      latestCasesSyncDate,
      latestTransactionsSyncDate,
    });

    const actual = await SyncCases.getCaseIds(context);

    expect(actual).toEqual({
      events: [],
      lastCasesSyncDate: latestCasesSyncDate,
      lastTransactionsSyncDate: latestTransactionsSyncDate,
    });
  });

  test('should return events to sync and last sync date from gateway', async () => {
    const lastSyncDate = '2025-01-01';
    const latestCasesSyncDate = '2025-02-11T10:30:00.124Z';
    const latestTransactionsSyncDate = '2025-02-11T12:45:00.789Z';
    const caseIds = MockData.buildArray(MockData.randomCaseId, 3);

    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds,
      latestCasesSyncDate,
      latestTransactionsSyncDate,
    });

    const syncState: CasesSyncState = {
      documentType: 'CASES_SYNC_STATE',
      lastCasesSyncDate: lastSyncDate,
      lastTransactionsSyncDate: lastSyncDate,
    };
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(syncState);

    const actual = await SyncCases.getCaseIds(context);

    const expected = {
      events: caseIds.map((caseId) => {
        return { caseId, type: 'CASE_CHANGED' };
      }),
      lastCasesSyncDate: latestCasesSyncDate,
      lastTransactionsSyncDate: latestTransactionsSyncDate,
    };

    expect(actual).toEqual(expected);
  });

  test('should use provided lastSyncDate if provided and return gateway latestSyncDate', async () => {
    const lastSyncDate = '2025-02-01T23:59:59.000Z';
    const latestCasesSyncDate = '2025-02-11T14:00:00.456Z';
    const latestTransactionsSyncDate = '2025-02-11T15:30:00.123Z';
    vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(
      new Error('this should not be called'),
    );

    const mockCaseIds = MockData.buildArray(MockData.randomCaseId, 3);

    const getUpdatedSpy = vi
      .spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds')
      .mockResolvedValue({
        caseIds: mockCaseIds,
        latestCasesSyncDate,
        latestTransactionsSyncDate,
      });

    const actual = await SyncCases.getCaseIds(context, lastSyncDate);
    expect(getUpdatedSpy).toHaveBeenCalled();
    expect(actual).toEqual({
      events: expect.anything(),
      lastCasesSyncDate: latestCasesSyncDate,
      lastTransactionsSyncDate: latestTransactionsSyncDate,
    });
  });

  test('should self-heal legacy sync state documents with single lastSyncDate field', async () => {
    const legacyLastSyncDate = '2025-01-15T08:00:00.000Z';
    const latestCasesSyncDate = '2025-02-11T10:30:00.124Z';
    const latestTransactionsSyncDate = '2025-02-11T12:45:00.789Z';
    const caseIds = MockData.buildArray(MockData.randomCaseId, 2);

    const getIdSpy = vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds,
      latestCasesSyncDate,
      latestTransactionsSyncDate,
    });

    // Mock legacy sync state with only lastSyncDate
    const legacySyncState: LegacyCasesSyncState = {
      documentType: 'CASES_SYNC_STATE',
      lastSyncDate: legacyLastSyncDate,
    };
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(legacySyncState);

    const actual = await SyncCases.getCaseIds(context);

    // Should call gateway with the legacy date, shifted back by the re-read margin
    expect(getIdSpy).toHaveBeenCalledWith(
      expect.anything(),
      '2025-01-14T08:00:00.000Z',
      '2025-01-14T08:00:00.000Z',
    );

    const expected = {
      events: caseIds.map((caseId) => {
        return { caseId, type: 'CASE_CHANGED' };
      }),
      lastCasesSyncDate: latestCasesSyncDate,
      lastTransactionsSyncDate: latestTransactionsSyncDate,
    };

    expect(actual).toEqual(expected);
  });

  test('should produce all CASE_CHANGED events', async () => {
    const caseIds = ['081-20-10001', '081-20-10002'];

    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds,
      latestCasesSyncDate: '2025-02-11T10:30:00.124Z',
      latestTransactionsSyncDate: '2025-02-11T12:45:00.789Z',
    });

    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
      documentType: 'CASES_SYNC_STATE',
      lastCasesSyncDate: '2025-01-01',
      lastTransactionsSyncDate: '2025-01-01',
    } as CasesSyncState);

    const actual = await SyncCases.getCaseIds(context);

    expect(actual.events).toEqual([
      { caseId: '081-20-10001', type: 'CASE_CHANGED' },
      { caseId: '081-20-10002', type: 'CASE_CHANGED' },
    ]);
  });
  test('should read the stored watermarks shifted back by the default 24-hour re-read margin', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
      documentType: 'CASES_SYNC_STATE',
      lastCasesSyncDate: '2025-02-11T10:30:00.000Z',
      lastTransactionsSyncDate: '2025-02-11T12:00:00.000Z',
    });
    const getIdSpy = vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds: [],
      latestCasesSyncDate: '2025-02-10T10:30:00.000Z',
      latestTransactionsSyncDate: '2025-02-10T12:00:00.000Z',
    });

    await SyncCases.getCaseIds(context);

    expect(getIdSpy).toHaveBeenCalledWith(
      expect.anything(),
      '2025-02-10T10:30:00.000Z',
      '2025-02-10T12:00:00.000Z',
    );
  });

  test('should subtract the configured casesSyncRereadHours from the stored watermarks', async () => {
    const configuredContext = await createMockApplicationContext({
      env: { CASES_SYNC_REREAD_HOURS: '6' },
    });
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
      documentType: 'CASES_SYNC_STATE',
      lastCasesSyncDate: '2025-02-11T10:30:00.000Z',
      lastTransactionsSyncDate: '2025-02-11T12:00:00.000Z',
    });
    const getIdSpy = vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds: [],
      latestCasesSyncDate: '2025-02-11T04:30:00.000Z',
      latestTransactionsSyncDate: '2025-02-11T06:00:00.000Z',
    });

    await SyncCases.getCaseIds(configuredContext);

    expect(getIdSpy).toHaveBeenCalledWith(
      expect.anything(),
      '2025-02-11T04:30:00.000Z',
      '2025-02-11T06:00:00.000Z',
    );
  });

  test('should pick up a case changed inside the re-read margin that the stored watermark would skip', async () => {
    const lateCaseId = '081-20-10003';
    // Stamped 30 minutes before the stored cases watermark, so only a start shifted back by the
    // margin is before the stamp.
    const rowStamp = Date.parse('2025-02-11T10:00:00.000Z');
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
      documentType: 'CASES_SYNC_STATE',
      lastCasesSyncDate: '2025-02-11T10:30:00.000Z',
      lastTransactionsSyncDate: '2025-02-11T12:00:00.000Z',
    });
    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockImplementation(
      async (_context, casesStart) => ({
        caseIds: Date.parse(casesStart) < rowStamp ? [lateCaseId] : [],
        latestCasesSyncDate: casesStart,
        latestTransactionsSyncDate: casesStart,
      }),
    );

    const actual = await SyncCases.getCaseIds(context);

    expect(actual.events).toEqual([{ type: 'CASE_CHANGED', caseId: lateCaseId }]);
  });

  test('should keep the stored watermarks when the gateway finds no rows and returns the shifted start', async () => {
    const storedCases = '2025-02-11T10:30:00.000Z';
    const storedTransactions = '2025-02-11T12:00:00.000Z';
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
      documentType: 'CASES_SYNC_STATE',
      lastCasesSyncDate: storedCases,
      lastTransactionsSyncDate: storedTransactions,
    });
    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds: [],
      latestCasesSyncDate: '2025-02-10T10:30:00.000Z',
      latestTransactionsSyncDate: '2025-02-10T12:00:00.000Z',
    });

    const actual = await SyncCases.getCaseIds(context);

    expect(actual).toEqual({
      events: [],
      lastCasesSyncDate: storedCases,
      lastTransactionsSyncDate: storedTransactions,
    });
  });

  test('should pass a caller-supplied lastSyncDate to the gateway without the re-read margin', async () => {
    const lastSyncDate = '2025-02-01T23:59:59.000Z';
    const getUpdatedSpy = vi
      .spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds')
      .mockResolvedValue({
        caseIds: [],
        latestCasesSyncDate: lastSyncDate,
        latestTransactionsSyncDate: lastSyncDate,
      });

    await SyncCases.getCaseIds(context, lastSyncDate);

    expect(getUpdatedSpy).toHaveBeenCalledWith(expect.anything(), lastSyncDate, lastSyncDate);
  });
});

describe('getCaseIdsInWindow tests', () => {
  let context: ApplicationContext;

  beforeEach(async () => {
    context = await createMockApplicationContext();
  });

  test('should read the window from the start date through the end date and return a case changed event per case', async () => {
    const caseIds = MockData.buildArray(MockData.randomCaseId, 3);
    const getUpdatedSpy = vi
      .spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds')
      .mockResolvedValue({
        caseIds,
        latestCasesSyncDate: '2025-02-01',
        latestTransactionsSyncDate: '2025-02-01',
      });

    const actual = await SyncCases.getCaseIdsInWindow(
      context,
      '2025-01-01',
      '2025-02-01T00:00:00.000Z',
    );

    expect(getUpdatedSpy).toHaveBeenCalledWith(
      expect.anything(),
      '2025-01-01',
      '2025-01-01',
      '2025-02-01T00:00:00.000Z',
    );
    expect(actual).toEqual({
      events: caseIds.map((caseId) => ({ caseId, type: 'CASE_CHANGED' })),
    });
  });

  test('should not read or depend on the stored sync state', async () => {
    const readSpy = vi.spyOn(MockMongoRepository.prototype, 'read');
    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockResolvedValue({
      caseIds: [],
      latestCasesSyncDate: '2025-01-01',
      latestTransactionsSyncDate: '2025-01-01',
    });

    await SyncCases.getCaseIdsInWindow(context, '2025-01-01', '2025-02-01T00:00:00.000Z');

    expect(readSpy).not.toHaveBeenCalled();
  });

  test.each([
    { description: 'a non-transient error', error: new Error('Login failed for user') },
    { description: 'a gateway timeout', error: new GatewayTimeoutError('SYNC-CASES') },
    { description: 'a 429', error: new TooManyRequestsError('SYNC-CASES') },
  ])('should rethrow $description instead of reporting the window as empty', async ({ error }) => {
    vi.spyOn(CasesLocalGateway.prototype, 'getUpdatedCaseIds').mockRejectedValue(error);

    await expect(
      SyncCases.getCaseIdsInWindow(context, '2025-01-01', '2025-02-01T00:00:00.000Z'),
    ).rejects.toBe(error);
  });
});
