import { describe, test, expect, vi, beforeEach } from 'vitest';
import { app, InvocationContext } from '@azure/functions';
import * as ExportAndLoadCaseModule from '../../../lib/use-cases/dataflows/export-and-load-case';
import * as DataflowTelemetry from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import * as CasesRuntimeStateModule from '../../../lib/use-cases/dataflows/cases-runtime-state';
import { TooManyRequestsError } from '../../../lib/common-errors/too-many-requests-error';
import { NotFoundError } from '../../../lib/common-errors/not-found-error';
import { CamsError } from '../../../lib/common-errors/cams-error';
import { UnknownError } from '../../../lib/common-errors/unknown-error';
import { StorageQueueHumbleObject } from '../../../lib/humble-objects/storage-queue-humble';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import * as MigrateCasesModule from '../../../lib/use-cases/dataflows/migrate-cases';
import { CaseSyncEvent } from '@common/cams/dataflow-events';
import { buildQueueError } from '../../../lib/use-cases/dataflows/queue-types';
import MockData from '@common/cams/test-utilities/mock-data';
import { CasesLocalGateway } from '../../../lib/adapters/gateways/cases.local.gateway';
import { MockMongoRepository } from '../../../lib/testing/mock-gateways/mock-mongo.repository';

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'migrate-cases',
    extraOutputs: new Map(),
    log: vi.fn(),
  }) as unknown as InvocationContext;

describe('migrate-cases handlePage', () => {
  beforeEach(() => {
    process.env.AzureWebJobsDataflowsStorage = 'DefaultEndpointsProtocol=https://test';
  });

  test('should process events and emit telemetry on success', async () => {
    const { handlePage } = (await import('./migrate-cases')) as unknown as {
      handlePage: (
        range: { start: number; end: number },
        invocationContext: InvocationContext,
      ) => Promise<void>;
    };
    const range = { start: 1, end: 100 };
    const invocationContext = makeInvocationContext();
    const events: CaseSyncEvent[] = [{ type: 'MIGRATION', caseId: '001-25-00001' }];

    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events,
      error: undefined,
    });
    vi.spyOn(ExportAndLoadCaseModule.default, 'exportAndLoad').mockResolvedValue(
      events as Awaited<ReturnType<typeof ExportAndLoadCaseModule.default.exportAndLoad>>,
    );
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await handlePage(range, invocationContext);

    expect(ExportAndLoadCaseModule.default.exportAndLoad).toHaveBeenCalledWith(
      expect.anything(),
      events,
    );
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handlePage',
      expect.anything(),
      expect.objectContaining({ success: true, documentsWritten: 1, documentsFailed: 0 }),
    );
  });

  test('should re-enqueue with backoff and emit rate-limited-requeued telemetry on 429', async () => {
    const { handlePage } = (await import('./migrate-cases')) as unknown as {
      handlePage: (
        range: { start: number; end: number; retryCount?: number },
        invocationContext: InvocationContext,
      ) => Promise<void>;
    };
    const range = { start: 1, end: 100, retryCount: 0 };
    const invocationContext = makeInvocationContext();
    const events: CaseSyncEvent[] = [{ type: 'MIGRATION', caseId: '001-25-00001' }];

    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events,
      error: undefined,
    });
    const tooManyError = new TooManyRequestsError('MIGRATE-CASES');
    vi.spyOn(ExportAndLoadCaseModule.default, 'exportAndLoad').mockRejectedValue(tooManyError);
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );

    const mockSendMessage = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(StorageQueueHumbleObject, 'fromConnectionString').mockReturnValue({
      sendMessage: mockSendMessage,
    } as unknown as StorageQueueHumbleObject);

    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await handlePage(range, invocationContext);

    expect(mockSendMessage).toHaveBeenCalledTimes(1);
    const [sentBody, visibilityTimeout] = mockSendMessage.mock.calls[0];
    expect(JSON.parse(sentBody)).toEqual(
      expect.objectContaining({
        start: 1,
        end: 100,
        retryCount: 1,
        firstAttemptAt: expect.any(String),
      }),
    );
    expect(visibilityTimeout).toBeGreaterThan(0);
    expect(visibilityTimeout).toBeLessThanOrEqual(600);
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handlePage',
      expect.anything(),
      expect.objectContaining({ success: false, error: 'rate-limited-requeued' }),
    );
  });

  test('should route to DLQ and emit telemetry when retry limit exhausted', async () => {
    const { handlePage } = (await import('./migrate-cases')) as unknown as {
      handlePage: (
        range: { start: number; end: number; retryCount?: number },
        invocationContext: InvocationContext,
      ) => Promise<void>;
    };
    const range = { start: 1, end: 100, retryCount: 10 };
    const invocationContext = makeInvocationContext();
    const events: CaseSyncEvent[] = [{ type: 'MIGRATION', caseId: '001-25-00001' }];

    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events,
      error: undefined,
    });
    const tooManyError = new TooManyRequestsError('MIGRATE-CASES');
    vi.spyOn(ExportAndLoadCaseModule.default, 'exportAndLoad').mockRejectedValue(tooManyError);
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await handlePage(range, invocationContext);

    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('dlq') }),
      expect.arrayContaining([
        expect.objectContaining({ type: 'QUEUE_ERROR', retryCount: 10, error: expect.anything() }),
      ]),
    );
    const [, dlqPayload] = (
      extraOutputsSetSpy.mock.calls as unknown as [{ queueName: string }, unknown][]
    ).find(([key]) => key.queueName?.includes('dlq'));
    expect(dlqPayload).toHaveLength(1);
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handlePage',
      expect.anything(),
      expect.objectContaining({ success: false, error: 'rate-limit-retry-exhausted' }),
    );
  });

  test('should re-throw on non-429 error', async () => {
    const { handlePage } = (await import('./migrate-cases')) as unknown as {
      handlePage: (
        range: { start: number; end: number },
        invocationContext: InvocationContext,
      ) => Promise<void>;
    };
    const range = { start: 1, end: 100 };
    const invocationContext = makeInvocationContext();
    const events: CaseSyncEvent[] = [{ type: 'MIGRATION', caseId: '001-25-00001' }];

    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events,
      error: undefined,
    });
    const error = new CamsError('MIGRATE-CASES', { message: 'Database connection failed' });
    vi.spyOn(ExportAndLoadCaseModule.default, 'exportAndLoad').mockRejectedValue(error);
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );

    await expect(handlePage(range, invocationContext)).rejects.toThrow(
      'Database connection failed',
    );
  });

  test('routes only the failed events to DLQ when exportAndLoad returns a mix of success and failure', async () => {
    const { handlePage } = (await import('./migrate-cases')) as unknown as {
      handlePage: (
        range: { start: number; end: number },
        invocationContext: InvocationContext,
      ) => Promise<void>;
    };
    const range = { start: 1, end: 100 };
    const invocationContext = makeInvocationContext();
    const okEvent: CaseSyncEvent = { type: 'MIGRATION', caseId: '001-25-00001' };
    const failedEvent: CaseSyncEvent = {
      type: 'MIGRATION',
      caseId: '001-25-00002',
      error: new CamsError('TEST', { message: 'bad' }),
    };

    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events: [okEvent, failedEvent],
      error: undefined,
    });
    vi.spyOn(ExportAndLoadCaseModule.default, 'exportAndLoad').mockResolvedValue([
      okEvent,
      failedEvent,
    ]);
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await handlePage(range, invocationContext);

    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('dlq') }),
      [failedEvent],
    );
    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handlePage',
      expect.anything(),
      expect.objectContaining({ success: true, documentsWritten: 1, documentsFailed: 1 }),
    );
  });

  test('routes a buildQueueError to DLQ and exports nothing when getPageOfCaseEvents fails', async () => {
    const { handlePage } = (await import('./migrate-cases')) as unknown as {
      handlePage: (
        range: { start: number; end: number },
        invocationContext: InvocationContext,
      ) => Promise<void>;
    };
    const range = { start: 1, end: 100 };
    const invocationContext = makeInvocationContext();
    const acmsError = new CamsError('MIGRATE-CASES-USE-CASE', { message: 'ACMS unavailable' });

    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events: undefined,
      error: acmsError,
    });
    const exportAndLoadSpy = vi
      .spyOn(ExportAndLoadCaseModule.default, 'exportAndLoad')
      .mockResolvedValue([]);
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handlePage(range, invocationContext);

    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('dlq') }),
      expect.objectContaining({ error: acmsError }),
    );
    expect(exportAndLoadSpy).toHaveBeenCalledWith(expect.anything(), []);
  });
});

describe('migrate-cases handleStart', () => {
  test('queues pages and stores runtime state when the migration table is empty and has cases', async () => {
    const { handleStart } = await import('./migrate-cases');
    const invocationContext = makeInvocationContext();

    vi.spyOn(MigrateCasesModule.default, 'emptyMigrationTable').mockResolvedValue({
      success: true,
    });
    vi.spyOn(MigrateCasesModule.default, 'loadMigrationTable').mockResolvedValue({ data: 150 });
    const storeRuntimeStateSpy = vi
      .spyOn(CasesRuntimeStateModule.default, 'storeRuntimeState')
      .mockResolvedValue(undefined);
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleStart({}, invocationContext);

    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('page') }),
      [
        { start: 1, end: 100 },
        { start: 101, end: 200 },
      ],
    );
    expect(storeRuntimeStateSpy).toHaveBeenCalled();
  });

  test('still queues pages and completes when storing runtime state fails', async () => {
    const { handleStart } = await import('./migrate-cases');
    const invocationContext = makeInvocationContext();

    vi.spyOn(MigrateCasesModule.default, 'emptyMigrationTable').mockResolvedValue({
      success: true,
    });
    vi.spyOn(MigrateCasesModule.default, 'loadMigrationTable').mockResolvedValue({ data: 150 });
    vi.spyOn(CasesRuntimeStateModule.default, 'storeRuntimeState').mockRejectedValue(
      new TooManyRequestsError('TEST'),
    );
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    const loggerWarnSpy = vi.spyOn(mockContext.logger, 'warn');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await expect(handleStart({}, invocationContext)).resolves.toBeUndefined();

    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('page') }),
      [
        { start: 1, end: 100 },
        { start: 101, end: 200 },
      ],
    );
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      'MIGRATE-CASES',
      expect.stringContaining('runtime state'),
    );
  });

  test('does nothing further and reports to DLQ when emptying the migration table fails', async () => {
    const { handleStart } = await import('./migrate-cases');
    const invocationContext = makeInvocationContext();
    const emptyError = new CamsError('TEST', { message: 'failed to empty table' });

    vi.spyOn(MigrateCasesModule.default, 'emptyMigrationTable').mockResolvedValue({
      error: emptyError,
    });
    const loadMigrationTableSpy = vi.spyOn(MigrateCasesModule.default, 'loadMigrationTable');
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await handleStart({}, invocationContext);

    expect(loadMigrationTableSpy).not.toHaveBeenCalled();
    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('dlq') }),
      expect.objectContaining({ error: emptyError }),
    );
    expect(telemetrySpy).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handleStart',
      expect.anything(),
      expect.objectContaining({ success: false }),
    );
  });

  test('reports to DLQ, queues no pages, and stores no runtime state when loading the migration table fails', async () => {
    const { handleStart } = await import('./migrate-cases');
    const invocationContext = makeInvocationContext();
    const loadError = new CamsError('TEST', { message: 'failed to load table' });

    vi.spyOn(MigrateCasesModule.default, 'emptyMigrationTable').mockResolvedValue({
      success: true,
    });
    vi.spyOn(MigrateCasesModule.default, 'loadMigrationTable').mockResolvedValue({
      error: loadError,
    });
    const storeRuntimeStateSpy = vi.spyOn(CasesRuntimeStateModule.default, 'storeRuntimeState');
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await handleStart({}, invocationContext);

    expect(extraOutputsSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('dlq') }),
      expect.objectContaining({ error: loadError }),
    );
    expect(extraOutputsSetSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ queueName: expect.stringContaining('page') }),
      expect.anything(),
    );
    expect(storeRuntimeStateSpy).not.toHaveBeenCalled();
    expect(telemetrySpy).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handleStart',
      expect.anything(),
      expect.objectContaining({ success: false }),
    );
  });

  test('registers DLQ as an output of handleStart so its failure reports are delivered', async () => {
    const MigrateCasesDataflow = (await import('./migrate-cases')).default;
    const storageQueueSpy = vi.spyOn(app, 'storageQueue').mockImplementation(() => {});

    MigrateCasesDataflow.setup();

    const handleStartRegistration = storageQueueSpy.mock.calls.find(([name]) =>
      name.endsWith('handleStart'),
    );
    expect(handleStartRegistration?.[1].extraOutputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ queueName: expect.stringContaining('dlq') }),
      ]),
    );
  });

  test('does nothing further when there are no cases to migrate', async () => {
    const { handleStart } = await import('./migrate-cases');
    const invocationContext = makeInvocationContext();

    vi.spyOn(MigrateCasesModule.default, 'emptyMigrationTable').mockResolvedValue({
      success: true,
    });
    vi.spyOn(MigrateCasesModule.default, 'loadMigrationTable').mockResolvedValue({ data: 0 });
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleStart({}, invocationContext);

    expect(extraOutputsSetSpy).not.toHaveBeenCalled();
  });

  test('logs and re-throws when an unexpected error occurs', async () => {
    const { handleStart } = await import('./migrate-cases');
    const invocationContext = makeInvocationContext();

    vi.spyOn(MigrateCasesModule.default, 'emptyMigrationTable').mockRejectedValue(
      new Error('boom'),
    );
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );

    await expect(handleStart({}, invocationContext)).rejects.toThrow('boom');
  });
});

describe('migrate-cases handleError', () => {
  test('routes a QueueError to HARD_STOP keeping its root cause and does not queue it for retry', async () => {
    const { handleError } = await import('./migrate-cases');
    const queueError = buildQueueError(
      new CamsError('TEST', { message: 'root cause' }),
      'MIGRATE-CASES',
      'handlePage',
    );
    const invocationContext = makeInvocationContext();
    const mockContext = await createMockApplicationContext();
    mockContext.extraOutputs = invocationContext.extraOutputs;
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleError(queueError, invocationContext);

    const outputs = Array.from(
      (invocationContext.extraOutputs as unknown as Map<{ queueName: string }, unknown>).entries(),
    );
    const hardStopOutput = outputs.find(([key]) => key.queueName?.includes('hard-stop'));
    expect(hardStopOutput?.[1]).toEqual([
      expect.objectContaining({
        type: 'QUEUE_ERROR',
        error: expect.objectContaining({ message: 'root cause' }),
      }),
    ]);
    const retryOutput = outputs.find(([key]) => key.queueName?.includes('retry'));
    expect(retryOutput).toBeUndefined();
  });

  test('abandons the event without queueing a retry when the error is a NotFoundError', async () => {
    const { handleError } = await import('./migrate-cases');
    const event: CaseSyncEvent = {
      type: 'MIGRATION',
      caseId: '001-25-00001',
      error: new NotFoundError('TEST'),
    };
    const invocationContext = makeInvocationContext();
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleError(event, invocationContext);

    expect(extraOutputsSetSpy).not.toHaveBeenCalled();
  });

  test('clears the error and queues the event for retry when the error is not a NotFoundError', async () => {
    const { handleError } = await import('./migrate-cases');
    const event: CaseSyncEvent = {
      type: 'MIGRATION',
      caseId: '001-25-00001',
      error: new CamsError('TEST', { message: 'transient failure' }),
      appointmentPatchFailed: true,
    };
    const invocationContext = makeInvocationContext();
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleError(event, invocationContext);

    const retryCall = extraOutputsSetSpy.mock.calls.find(([key]) =>
      (key as { queueName?: string }).queueName?.includes('retry'),
    );
    expect(retryCall).toBeDefined();
    const [retryEvent] = retryCall?.[1] as CaseSyncEvent[];
    expect(retryEvent.caseId).toBe(event.caseId);
    expect(retryEvent.error).toBeUndefined();
    expect(retryEvent.appointmentPatchFailed).toBe(true);
  });
});

describe('migrate-cases handleRetry', () => {
  const queuedTo = (extraOutputsSetSpy: { mock: { calls: unknown[][] } }, queue: string) =>
    extraOutputsSetSpy.mock.calls
      .filter(([key]) => (key as { queueName?: string }).queueName?.includes(queue))
      .flatMap(([, events]) => events as CaseSyncEvent[]);

  test('routes to HARD_STOP without calling exportCase once the retry limit is exceeded', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = {
      type: 'MIGRATION',
      caseId: '001-25-00001',
      retryCount: 3,
      appointmentPatchFailed: true,
    };
    const invocationContext = makeInvocationContext();
    const exportCaseSpy = vi.spyOn(ExportAndLoadCaseModule.default, 'exportCase');
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleRetry(event, invocationContext);

    expect(exportCaseSpy).not.toHaveBeenCalled();
    const hardStopCall = extraOutputsSetSpy.mock.calls.find(([key]) =>
      (key as { queueName?: string }).queueName?.includes('hard-stop'),
    );
    expect(hardStopCall).toBeDefined();
    const [hardStopEvent] = hardStopCall?.[1] as CaseSyncEvent[];
    expect(hardStopEvent.retryCount).toBe(4);
    expect(hardStopEvent).toEqual(
      expect.objectContaining({ retryCount: 4, appointmentPatchFailed: true }),
    );
  });

  test('routes to DLQ with an export-failed disposition when exportCase returns an error', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = { type: 'MIGRATION', caseId: '001-25-00001' };
    const invocationContext = makeInvocationContext();
    const exportError = new UnknownError('TEST', { message: 'export failed' });

    vi.spyOn(ExportAndLoadCaseModule.default, 'exportCase').mockResolvedValue({
      error: exportError,
    });
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleRetry(event, invocationContext);

    const dlqCall = extraOutputsSetSpy.mock.calls.find(([key]) =>
      (key as { queueName?: string }).queueName?.includes('dlq'),
    );
    expect(dlqCall).toBeDefined();
    const [dlqEvent] = dlqCall?.[1] as CaseSyncEvent[];
    expect(dlqEvent.error).toBe(exportError);
  });

  test('routes to DLQ with a load-failed disposition when loadCase fails', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = { type: 'MIGRATION', caseId: '001-25-00001' };
    const invocationContext = makeInvocationContext();
    const loadError = new CamsError('TEST', { message: 'load failed' });

    vi.spyOn(ExportAndLoadCaseModule.default, 'exportCase').mockResolvedValue({
      caseDetail: MockData.getDxtrCase(),
    });
    vi.spyOn(ExportAndLoadCaseModule.default, 'loadCase').mockResolvedValue({ error: loadError });
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleRetry(event, invocationContext);

    const dlqCall = extraOutputsSetSpy.mock.calls.find(([key]) =>
      (key as { queueName?: string }).queueName?.includes('dlq'),
    );
    expect(dlqCall).toBeDefined();
    const [dlqEvent] = dlqCall?.[1] as CaseSyncEvent[];
    expect(dlqEvent.error).toBe(loadError);
  });

  test('sets no outputs when export and load both succeed', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = { type: 'MIGRATION', caseId: '001-25-00001' };
    const invocationContext = makeInvocationContext();

    vi.spyOn(ExportAndLoadCaseModule.default, 'exportCase').mockResolvedValue({
      caseDetail: MockData.getDxtrCase(),
    });
    vi.spyOn(ExportAndLoadCaseModule.default, 'loadCase').mockResolvedValue({});
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleRetry(event, invocationContext);

    expect(extraOutputsSetSpy).not.toHaveBeenCalled();
  });

  test('routes a flagged event to HARD_STOP when its load succeeds', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = {
      type: 'MIGRATION',
      caseId: '001-25-00001',
      appointmentPatchFailed: true,
    };
    const invocationContext = makeInvocationContext();
    const traceSpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    vi.spyOn(ExportAndLoadCaseModule.default, 'exportCase').mockResolvedValue({
      caseDetail: MockData.getDxtrCase(),
    });
    vi.spyOn(ExportAndLoadCaseModule.default, 'loadCase').mockResolvedValue({});
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleRetry(event, invocationContext);

    expect(queuedTo(extraOutputsSetSpy, 'dlq')).toEqual([]);
    expect(queuedTo(extraOutputsSetSpy, 'hard-stop')).toEqual([
      expect.objectContaining({ caseId: '001-25-00001', appointmentPatchFailed: true }),
    ]);
    expect(traceSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handleRetry',
      expect.anything(),
      expect.objectContaining({
        success: true,
        documentsWritten: 1,
        documentsFailed: 1,
        details: expect.objectContaining({ disposition: 'appointment-patch-failed' }),
      }),
    );
  });

  test('routes a flagged event to DLQ when its load fails', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = {
      type: 'MIGRATION',
      caseId: '001-25-00001',
      appointmentPatchFailed: true,
    };
    const invocationContext = makeInvocationContext();
    const loadError = new CamsError('TEST', { message: 'load failed' });

    vi.spyOn(ExportAndLoadCaseModule.default, 'exportCase').mockResolvedValue({
      caseDetail: MockData.getDxtrCase(),
    });
    vi.spyOn(ExportAndLoadCaseModule.default, 'loadCase').mockResolvedValue({ error: loadError });
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleRetry(event, invocationContext);

    expect(queuedTo(extraOutputsSetSpy, 'hard-stop')).toEqual([]);
    expect(queuedTo(extraOutputsSetSpy, 'dlq')).toEqual([
      expect.objectContaining({ caseId: '001-25-00001', error: loadError }),
    ]);
  });

  test('loads the case that exportCase fetched, as a SYNCED_CASE, and writes nothing on success', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = { type: 'MIGRATION', caseId: '001-25-00001' };
    const invocationContext = makeInvocationContext();

    vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(
      MockData.getCaseDetail({ override: { caseId: '001-25-00001' } }),
    );
    const syncSpy = vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockResolvedValue();
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    await handleRetry(event, invocationContext);

    expect(syncSpy).toHaveBeenCalledWith(
      expect.objectContaining({ caseId: '001-25-00001', documentType: 'SYNCED_CASE' }),
    );
    expect(extraOutputsSetSpy).not.toHaveBeenCalled();
  });

  test('logs and re-throws when an unexpected error occurs', async () => {
    const { handleRetry } = await import('./migrate-cases');
    const event: CaseSyncEvent = { type: 'MIGRATION', caseId: '001-25-00001' };
    const invocationContext = makeInvocationContext();

    vi.spyOn(ExportAndLoadCaseModule.default, 'exportCase').mockRejectedValue(new Error('boom'));
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );

    await expect(handleRetry(event, invocationContext)).rejects.toThrow('boom');
  });
});

describe('migrate-cases failed retry keeps debtor data out of queue writes', () => {
  beforeEach(() => {
    process.env.AzureWebJobsDataflowsStorage = 'DefaultEndpointsProtocol=https://test';
  });

  test('DLQ, RETRY, and HARD_STOP outputs carry no debtor name after the page fails and is retried', async () => {
    const { handlePage, handleError, handleRetry } = await import('./migrate-cases');
    const bCase = MockData.getCaseDetail({ override: { debtor: { name: 'REDACTION-PROBE' } } });
    const invocationContext = makeInvocationContext();

    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events: [{ type: 'MIGRATION', caseId: '001-25-00001' }],
      error: undefined,
    });
    vi.spyOn(CasesLocalGateway.prototype, 'getCaseDetail').mockResolvedValue(bCase);
    vi.spyOn(MockMongoRepository.prototype, 'syncDxtrCase').mockRejectedValue(
      new CamsError('TEST', { message: 'load failed' }),
    );
    const mockContext = await createMockApplicationContext();
    const extraOutputsSetSpy = vi.spyOn(mockContext.extraOutputs, 'set');
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(mockContext);

    // The events are shared objects that later handlers mutate, so the spy's recorded arguments
    // show only each event's final state. Serialize each write when its handler returns instead.
    const serializedWrites: { queue: string; payload: string }[] = [];
    const recordWritesDuring = async (run: () => Promise<void>) => {
      const callsBefore = extraOutputsSetSpy.mock.calls.length;
      await run();
      for (const [output, payload] of extraOutputsSetSpy.mock.calls.slice(callsBefore)) {
        serializedWrites.push({
          queue: (output as { queueName: string }).queueName,
          payload: JSON.stringify(payload),
        });
      }
    };
    // Each read parses fresh copies, so a handler that mutates its input cannot change the input
    // the next step receives. This matches what the queue delivers: a JSON copy of the write.
    const eventsWrittenTo = (queue: string): CaseSyncEvent[] =>
      serializedWrites
        .filter((write) => write.queue.includes(queue))
        .flatMap((write) => JSON.parse(write.payload) as CaseSyncEvent[]);

    await recordWritesDuring(() => handlePage({ start: 1, end: 100 }, invocationContext));
    const [failedPageEvent] = eventsWrittenTo('dlq');
    expect(failedPageEvent).toEqual(expect.objectContaining({ caseId: '001-25-00001' }));

    await recordWritesDuring(() => handleError(failedPageEvent, invocationContext));
    const [retryEvent] = eventsWrittenTo('retry');
    expect(retryEvent).toEqual(expect.objectContaining({ caseId: '001-25-00001' }));

    await recordWritesDuring(() => handleRetry(retryEvent, invocationContext));
    const [retrySnapshot] = eventsWrittenTo('retry');
    await recordWritesDuring(() =>
      handleRetry({ ...retrySnapshot, retryCount: 3 }, invocationContext),
    );

    expect(eventsWrittenTo('hard-stop')).toEqual([
      expect.objectContaining({ caseId: '001-25-00001' }),
    ]);
    const allWrites = serializedWrites.map((write) => write.payload).join('\n');
    expect(allWrites).toContain('001-25-00001');
    expect(allWrites).not.toContain('REDACTION-PROBE');
  });
});

describe('migrate-cases handlePage skipped events', () => {
  test('does not count a skipped case as written', async () => {
    process.env.AzureWebJobsDataflowsStorage = 'DefaultEndpointsProtocol=https://test';
    const { handlePage } = (await import('./migrate-cases')) as unknown as {
      handlePage: (
        range: { start: number; end: number },
        invocationContext: InvocationContext,
      ) => Promise<void>;
    };
    const events: CaseSyncEvent[] = [
      { type: 'MIGRATION', caseId: '001-25-00001' },
      { type: 'MIGRATION', caseId: '001-25-00002' },
    ];
    vi.spyOn(MigrateCasesModule.default, 'getPageOfCaseEvents').mockResolvedValue({
      events,
      error: undefined,
    });
    vi.spyOn(ExportAndLoadCaseModule.default, 'exportAndLoad').mockResolvedValue([
      events[0],
      { ...events[1], skipped: true },
    ]);
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(
      await createMockApplicationContext(),
    );
    const telemetrySpy = vi.spyOn(DataflowTelemetry, 'completeDataflowTrace');

    await handlePage({ start: 1, end: 100 }, makeInvocationContext());

    expect(telemetrySpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'MIGRATE-CASES',
      'handlePage',
      expect.anything(),
      expect.objectContaining({ documentsWritten: 1, documentsFailed: 0 }),
    );
  });
});
