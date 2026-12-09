import { describe, test, expect, vi, beforeEach } from 'vitest';
import { InvocationContext } from '@azure/functions';
import * as ArchiveCaseDocuments from '../../../lib/use-cases/dataflows/archive-case-documents';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import { TooManyRequestsError } from '../../../lib/common-errors/too-many-requests-error';
import { CamsError } from '../../../lib/common-errors/cams-error';
import { StorageQueueHumbleObject } from '../../../lib/humble-objects/storage-queue-humble';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import { MockMongoRepository } from '../../../lib/testing/mock-gateways/mock-mongo.repository';
import { AcmsGatewayImpl } from '../../../lib/adapters/gateways/acms/acms.gateway';
import { CASE_DELETED_EVENT_QUEUE } from '../../../lib/storage-queues';

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'sync-deleted-cases',
    extraOutputs: new Map(),
    log: vi.fn(),
  }) as unknown as InvocationContext;

const makeArchiveMessage = (caseId: string, retryCount?: number) => ({
  type: 'CASE_DELETED' as const,
  caseId,
  deletedDate: '2025-01-01',
  ...(retryCount !== undefined ? { retryCount } : {}),
});

describe('sync-deleted-cases detectDeletedCasesTimer', () => {
  const LAST_CHANGE_DATE = '2025-01-15';
  const LATEST_DELETED_DATE = '2025-02-11';
  const DELETED_CASE_IDS = ['001-25-00001', '002-25-00002'];

  beforeEach(() => {
    process.env.AzureWebJobsDataflowsStorage = 'DefaultEndpointsProtocol=https://test';
  });

  async function arrangeTimer({
    caseIds = DELETED_CASE_IDS,
    latestDeletedCaseDate = LATEST_DELETED_DATE,
    upsertError,
  }: {
    caseIds?: string[];
    latestDeletedCaseDate?: string;
    upsertError?: Error;
  } = {}) {
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
      documentType: 'DELETED_CASES_SYNC_STATE',
      lastChangeDate: LAST_CHANGE_DATE,
    });
    vi.spyOn(AcmsGatewayImpl.prototype, 'getDeletedCaseIds').mockResolvedValue({
      caseIds,
      latestDeletedCaseDate,
    });

    const upsertSpy = vi.spyOn(MockMongoRepository.prototype, 'upsert');
    if (upsertError) {
      upsertSpy.mockRejectedValue(upsertError);
    } else {
      upsertSpy.mockResolvedValue(undefined as never);
    }

    const sendMessage = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(StorageQueueHumbleObject, 'fromConnectionString').mockImplementation(
      (_connectionString, queueName) => {
        if (queueName !== CASE_DELETED_EVENT_QUEUE.queueName) {
          throw new Error(`unexpected queue ${queueName}`);
        }
        return { sendMessage } as unknown as StorageQueueHumbleObject;
      },
    );

    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');
    return { sendMessage, upsertSpy, telemetrySpy };
  }

  async function runTimer() {
    const { detectDeletedCasesTimer } = await import('./sync-deleted-cases');
    return detectDeletedCasesTimer(null as never, makeInvocationContext());
  }

  function sentBodies(send: { mock: { calls: unknown[][] } }) {
    return send.mock.calls.map(([body]) => JSON.parse(body as string));
  }

  test('should send each deleted case to the case deleted queue and store the latest deleted date', async () => {
    const { sendMessage, upsertSpy, telemetrySpy } = await arrangeTimer();

    await runTimer();

    expect(sentBodies(sendMessage)).toEqual(
      DELETED_CASE_IDS.map((caseId) => ({
        type: 'CASE_DELETED',
        caseId,
        deletedDate: LATEST_DELETED_DATE,
      })),
    );
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ lastChangeDate: LATEST_DELETED_DATE }),
    );
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'detectDeletedCasesTimer',
      expect.anything(),
      expect.objectContaining({ success: true, documentsWritten: DELETED_CASE_IDS.length }),
    );
  });

  test('should leave the date unstored, report a failed trace and rethrow when a send fails', async () => {
    const { sendMessage, upsertSpy, telemetrySpy } = await arrangeTimer();
    sendMessage
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('queue unavailable'));

    await expect(runTimer()).rejects.toThrow('queue unavailable');

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'detectDeletedCasesTimer',
      expect.anything(),
      expect.objectContaining({ success: false, error: 'queue unavailable' }),
    );
    expect(telemetrySpy).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ success: true }),
    );
  });

  test('should report failure telemetry and rethrow when the sync state write fails', async () => {
    const { telemetrySpy } = await arrangeTimer({
      upsertError: new Error('state write failed'),
    });

    await expect(runTimer()).rejects.toThrow('state write failed');

    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'detectDeletedCasesTimer',
      expect.anything(),
      expect.objectContaining({ success: false, error: 'state write failed' }),
    );
    expect(telemetrySpy).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ success: true }),
    );
  });

  test('should report a failed trace, send nothing and leave the date unstored when detection fails', async () => {
    const { sendMessage, upsertSpy, telemetrySpy } = await arrangeTimer();
    vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(
      new Error('Cosmos request timed out'),
    );

    await expect(runTimer()).rejects.toThrow('Cosmos request timed out');

    expect(sendMessage).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'detectDeletedCasesTimer',
      expect.anything(),
      expect.objectContaining({ success: false, error: 'Cosmos request timed out' }),
    );
    expect(telemetrySpy).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ success: true }),
    );
  });

  test('should reject, report a failed trace and leave the date unstored when the storage variable is unset', async () => {
    const { sendMessage, upsertSpy, telemetrySpy } = await arrangeTimer();
    const previousConnectionString = process.env.AzureWebJobsDataflowsStorage;
    delete process.env.AzureWebJobsDataflowsStorage;

    try {
      await expect(runTimer()).rejects.toThrow(
        'Missing required environment variable: AzureWebJobsDataflowsStorage',
      );
    } finally {
      process.env.AzureWebJobsDataflowsStorage = previousConnectionString;
    }

    expect(sendMessage).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'detectDeletedCasesTimer',
      expect.anything(),
      expect.objectContaining({
        success: false,
        error: 'Missing required environment variable: AzureWebJobsDataflowsStorage',
      }),
    );
  });

  test('should send nothing and store the unchanged date when no cases were deleted', async () => {
    const { sendMessage, upsertSpy, telemetrySpy } = await arrangeTimer({
      caseIds: [],
      latestDeletedCaseDate: LAST_CHANGE_DATE,
    });

    await runTimer();

    expect(sendMessage).not.toHaveBeenCalled();
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ lastChangeDate: LAST_CHANGE_DATE }),
    );
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'detectDeletedCasesTimer',
      expect.anything(),
      expect.objectContaining({ success: true, documentsWritten: 0 }),
    );
  });
});

describe('sync-deleted-cases archiveDeletedCaseQueue', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.AzureWebJobsDataflowsStorage = 'DefaultEndpointsProtocol=https://test';
  });

  test('should archive case and emit success telemetry', async () => {
    const { archiveDeletedCaseQueue } = await import('./sync-deleted-cases');
    const message = makeArchiveMessage('001-25-00001');
    const invocationContext = makeInvocationContext();

    const archiveSummary = { caseId: '001-25-00001', archivedCount: 3, errors: [] };
    vi.spyOn(ArchiveCaseDocuments, 'archiveCaseAndRelatedDocuments').mockResolvedValue(
      archiveSummary,
    );
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await archiveDeletedCaseQueue(message, invocationContext);

    expect(ArchiveCaseDocuments.archiveCaseAndRelatedDocuments).toHaveBeenCalledWith(
      expect.anything(),
      '001-25-00001',
    );
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'archiveDeletedCaseQueue',
      expect.anything(),
      expect.objectContaining({ success: true, documentsWritten: 3, documentsFailed: 0 }),
    );
  });

  test('should route to DLQ when archive completes with non-transient step errors', async () => {
    const { archiveDeletedCaseQueue } = await import('./sync-deleted-cases');
    const message = makeArchiveMessage('001-25-00001');
    const invocationContext = makeInvocationContext();

    const archiveSummary = {
      caseId: '001-25-00001',
      archivedCount: 2,
      errors: [{ type: 'orders', error: 'boom' }],
    };
    vi.spyOn(ArchiveCaseDocuments, 'archiveCaseAndRelatedDocuments').mockResolvedValue(
      archiveSummary,
    );
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await archiveDeletedCaseQueue(message, invocationContext);

    const outputs = Array.from(
      (invocationContext.extraOutputs as unknown as Map<{ queueName: string }, unknown>).entries(),
    );
    const dlqOutput = outputs.find(([key]) => key.queueName?.includes('dlq'));
    expect(dlqOutput).toBeDefined();
    const dlqPayload = dlqOutput?.[1] as { event: unknown; error: string };
    expect(dlqPayload.event).toEqual(message);
    expect(dlqPayload.error).toContain('orders: boom');
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'archiveDeletedCaseQueue',
      expect.anything(),
      expect.objectContaining({ success: false, documentsWritten: 2, documentsFailed: 1 }),
    );
  });

  test('should not write to DLQ when archive completes with no errors', async () => {
    const { archiveDeletedCaseQueue } = await import('./sync-deleted-cases');
    const message = makeArchiveMessage('001-25-00001');
    const invocationContext = makeInvocationContext();

    const archiveSummary = { caseId: '001-25-00001', archivedCount: 2, errors: [] };
    vi.spyOn(ArchiveCaseDocuments, 'archiveCaseAndRelatedDocuments').mockResolvedValue(
      archiveSummary,
    );
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );

    await archiveDeletedCaseQueue(message, invocationContext);

    const outputs = Array.from(
      (invocationContext.extraOutputs as unknown as Map<{ queueName: string }, unknown>).entries(),
    );
    const dlqOutput = outputs.find(([key]) => key.queueName?.includes('dlq'));
    expect(dlqOutput).toBeUndefined();
  });

  test('should re-enqueue with backoff on 429 error', async () => {
    const { archiveDeletedCaseQueue } = await import('./sync-deleted-cases');
    const message = makeArchiveMessage('001-25-00001', 0);
    const invocationContext = makeInvocationContext();

    const tooManyError = new TooManyRequestsError('SYNC-DELETED-CASES');
    vi.spyOn(ArchiveCaseDocuments, 'archiveCaseAndRelatedDocuments').mockRejectedValue(
      tooManyError,
    );
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );

    const mockSendMessage = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(StorageQueueHumbleObject, 'fromConnectionString').mockReturnValue({
      sendMessage: mockSendMessage,
    } as unknown as StorageQueueHumbleObject);

    await archiveDeletedCaseQueue(message, invocationContext);

    expect(mockSendMessage).toHaveBeenCalled();
  });

  test('should emit rate-limited-requeued telemetry on 429 retry', async () => {
    const { archiveDeletedCaseQueue } = await import('./sync-deleted-cases');
    const message = makeArchiveMessage('001-25-00001', 0);
    const invocationContext = makeInvocationContext();

    const tooManyError = new TooManyRequestsError('SYNC-DELETED-CASES');
    vi.spyOn(ArchiveCaseDocuments, 'archiveCaseAndRelatedDocuments').mockRejectedValue(
      tooManyError,
    );
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    vi.spyOn(StorageQueueHumbleObject, 'fromConnectionString').mockReturnValue({
      sendMessage: vi.fn().mockResolvedValue(undefined),
    } as unknown as StorageQueueHumbleObject);

    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await archiveDeletedCaseQueue(message, invocationContext);

    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'archiveDeletedCaseQueue',
      expect.anything(),
      expect.objectContaining({ success: false, error: 'rate-limited-requeued' }),
    );
  });

  test('should route to DLQ and emit telemetry when retry limit exhausted', async () => {
    const { archiveDeletedCaseQueue } = await import('./sync-deleted-cases');
    const message = makeArchiveMessage('001-25-00001', 10);
    const invocationContext = makeInvocationContext();

    const tooManyError = new TooManyRequestsError('SYNC-DELETED-CASES');
    vi.spyOn(ArchiveCaseDocuments, 'archiveCaseAndRelatedDocuments').mockRejectedValue(
      tooManyError,
    );

    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await archiveDeletedCaseQueue(message, invocationContext);

    const dlqCall = extraOutputsSetSpy.mock.calls.find(([key]) =>
      (key as { queueName?: string }).queueName?.includes('dlq'),
    );
    expect(dlqCall).toBeDefined();

    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('SYNC-DELETED-CASES'),
      'archiveDeletedCaseQueue',
      expect.anything(),
      expect.objectContaining({ success: false, error: 'rate-limit-retry-exhausted' }),
    );
  });

  test('should route to DLQ and throw on non-429 error', async () => {
    const { archiveDeletedCaseQueue } = await import('./sync-deleted-cases');
    const message = makeArchiveMessage('001-25-00001');
    const invocationContext = makeInvocationContext();

    const error = new CamsError('SYNC-DELETED-CASES', { message: 'Database connection failed' });
    vi.spyOn(ArchiveCaseDocuments, 'archiveCaseAndRelatedDocuments').mockRejectedValue(error);
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );

    await expect(archiveDeletedCaseQueue(message, invocationContext)).rejects.toThrow(
      'Database connection failed',
    );

    const outputs = Array.from(
      (invocationContext.extraOutputs as unknown as Map<{ queueName: string }, unknown>).entries(),
    );
    const dlqOutput = outputs.find(([key]) => key.queueName?.includes('dlq'));
    expect(dlqOutput).toBeDefined();
  });
});
