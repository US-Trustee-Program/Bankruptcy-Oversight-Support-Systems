import { afterEach, beforeEach, describe, expect, MockInstance, test, vi } from 'vitest';
import { app, InvocationContext } from '@azure/functions';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import { ApplicationContext } from '../../../lib/adapters/types/basic';
import { CamsError } from '../../../lib/common-errors/cams-error';
import { StorageQueueHumbleObject } from '../../../lib/humble-objects/storage-queue-humble';
import LoadTodFaxNumbersUseCase, {
  FaxLoadPassOutcome,
} from '../../../lib/use-cases/dataflows/load-tod-fax-numbers';
import LoadTodFaxNumbers, { handleStart } from './load-tod-fax-numbers';

const MODULE_NAME = 'LOAD-TOD-FAX-NUMBERS';
const START_QUEUE_NAME = 'load-tod-fax-numbers-start';
const REVIEW_LIST = 'migration-files/load-tod-fax-numbers-review.csv';

const invocationContext = {
  invocationId: 'test-id',
  functionName: 'load-tod-fax-numbers',
  log: vi.fn(),
} as unknown as InvocationContext;

const completed: Extract<FaxLoadPassOutcome, { kind: 'complete' }> = {
  kind: 'complete',
  results: [
    { trusteeId: 't1', outcome: 'loaded' },
    {
      trusteeId: 't2',
      outcome: 'review',
      trusteeName: 'Pat Poe',
      reason: 'The closest TOD records have different fax numbers.',
      todFaxNumbers: 'TOD ID 1: 212-555-0199; TOD ID 2: 212-555-0144',
    },
    { trusteeId: 't3', outcome: 'failed' },
    { trusteeId: 't4', outcome: 'savedMeanwhile' },
  ],
  counts: {
    loaded: 1,
    historyAdded: 2,
    loadedEarlier: 3,
    alreadyHadFax: 4,
    review: 5,
    unusable: 6,
    noTodFax: 7,
    todRecordMissing: 8,
    notFromTod: 9,
    savedMeanwhile: 10,
    failed: 11,
  },
};

describe('load-tod-fax-numbers dataflow', () => {
  let context: ApplicationContext;
  let info: MockInstance;
  let logError: MockInstance;
  let runPass: MockInstance;
  let writeReport: MockInstance;
  const originalStorage = process.env.AzureWebJobsDataflowsStorage;

  beforeEach(async () => {
    vi.restoreAllMocks();
    process.env.AzureWebJobsDataflowsStorage = 'UseDevelopmentStorage=true';
    context = await createMockApplicationContext();
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(context);
    info = vi.spyOn(context.logger, 'info');
    logError = vi.spyOn(context.logger, 'error');
    runPass = vi
      .spyOn(LoadTodFaxNumbersUseCase, 'runLoadPass')
      .mockResolvedValue({ data: completed });
    writeReport = vi
      .spyOn(LoadTodFaxNumbersUseCase, 'writeReviewReport')
      .mockResolvedValue(REVIEW_LIST);
  });

  afterEach(() => {
    if (originalStorage === undefined) delete process.env.AzureWebJobsDataflowsStorage;
    else process.env.AzureWebJobsDataflowsStorage = originalStorage;
  });

  test('should log every count and where the review list is, with no names or fax numbers', async () => {
    await handleStart({}, invocationContext);

    expect(writeReport).toHaveBeenCalledWith(context, completed.results);
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      MODULE_NAME,
      'TOD fax load complete. Loaded: 1, History added: 2, Loaded earlier: 3, Already had a fax: 4, ' +
        'To review: 5, Unusable in TOD: 6, No fax in TOD: 7, TOD record missing: 8, Not from TOD: 9, ' +
        'Saved during the load: 10, Failed: 11. Failed trustees: t3. ' +
        `Trustees saved during the load: t4. Review list: ${REVIEW_LIST}`,
    );
  });

  test.each([
    ['a fresh run', {}, { loaded: 0, historyAdded: 0 }],
    ['a continuation', { state: { loaded: 42, historyAdded: 1 } }, { loaded: 42, historyAdded: 1 }],
  ])('should start %s from the right state', async (_description, message, state) => {
    await handleStart(message, invocationContext);

    expect(runPass).toHaveBeenCalledWith(context, state, { startedAt: expect.any(Number) });
  });

  test('should log why the load stopped', async () => {
    runPass.mockResolvedValue({ error: new CamsError(MODULE_NAME, { message: 'TOD timed out.' }) });

    await handleStart({}, invocationContext);

    expect(logError).toHaveBeenCalledWith(MODULE_NAME, 'TOD fax load stopped. TOD timed out.');
    expect(writeReport).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  test('should still log the counts when the review list cannot be written', async () => {
    writeReport.mockRejectedValue(new Error('Storage unavailable'));

    await handleStart({}, invocationContext);

    expect(logError).toHaveBeenCalledWith(
      MODULE_NAME,
      'The review list could not be written. Storage unavailable',
    );
    expect(info.mock.calls[0][1]).toContain('Loaded: 1');
    expect(info.mock.calls[0][1]).not.toContain('Review list:');
  });

  describe('when the invocation budget is spent', () => {
    let sendMessage: MockInstance;

    beforeEach(() => {
      sendMessage = vi.fn().mockResolvedValue(undefined);
      vi.spyOn(StorageQueueHumbleObject, 'fromConnectionString').mockReturnValue({
        sendMessage,
      } as unknown as StorageQueueHumbleObject);
      runPass.mockResolvedValue({
        data: { kind: 'escape', state: { loaded: 7, historyAdded: 0 }, backoffSeconds: 120 },
      });
    });

    test('should queue a delayed continuation and not report completion', async () => {
      await handleStart({}, invocationContext);

      expect(StorageQueueHumbleObject.fromConnectionString).toHaveBeenCalledWith(
        'UseDevelopmentStorage=true',
        START_QUEUE_NAME,
      );
      expect(sendMessage).toHaveBeenCalledWith(
        JSON.stringify({ state: { loaded: 7, historyAdded: 0 } }),
        150,
      );
      expect(writeReport).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledWith(MODULE_NAME, expect.stringContaining('Loaded so far: 7'));
    });

    test('should log that the load stopped when the continuation cannot be queued', async () => {
      sendMessage.mockRejectedValue(new Error('Queue unavailable'));

      await handleStart({}, invocationContext);

      expect(logError).toHaveBeenCalledWith(
        MODULE_NAME,
        'TOD fax load stopped: the continuation could not be enqueued. Run it again. Loaded so far: 7. Queue unavailable',
      );
    });

    test('should log that the load stopped when the storage connection is not configured', async () => {
      delete process.env.AzureWebJobsDataflowsStorage;

      await handleStart({}, invocationContext);

      expect(sendMessage).not.toHaveBeenCalled();
      expect(logError).toHaveBeenCalledWith(
        MODULE_NAME,
        expect.stringContaining('AzureWebJobsDataflowsStorage'),
      );
    });
  });

  test('should register the start queue', () => {
    const storageQueue = vi.spyOn(app, 'storageQueue').mockImplementation(() => {});

    LoadTodFaxNumbers.setup();

    expect(storageQueue).toHaveBeenCalledExactlyOnceWith(
      `${MODULE_NAME}-handleStart`,
      expect.objectContaining({ queueName: START_QUEUE_NAME, handler: handleStart }),
    );
  });
});
