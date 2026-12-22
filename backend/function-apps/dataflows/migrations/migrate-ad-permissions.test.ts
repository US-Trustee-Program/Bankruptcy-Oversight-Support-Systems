import { describe, test, expect, vi, beforeEach, afterEach, MockInstance } from 'vitest';
import { app, InvocationContext } from '@azure/functions';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import { ApplicationContext } from '../../../lib/adapters/types/basic';
import { CamsError } from '../../../lib/common-errors/cams-error';
import { StorageQueueHumbleObject } from '../../../lib/humble-objects/storage-queue-humble';
import MigrateAdPermissionsUseCase, {
  AdMigrationSummary,
} from '../../../lib/use-cases/user-access/migrate-ad-permissions';
import { buildQueueName } from '../dataflows-common';
import MigrateAdPermissionsDataflow, { handleStart } from './migrate-ad-permissions';

const MODULE_NAME = 'MIGRATE-AD-PERMISSIONS';
const START_QUEUE_NAME = buildQueueName(MODULE_NAME, 'start');
// The handler adds a fixed 30 second delay to the backoff the use case recommends.
const CONTINUATION_DELAY_SECONDS = 30;
const BACKOFF_SECONDS = 120;

const makeInvocationContext = (): InvocationContext =>
  ({
    invocationId: 'test-id',
    functionName: 'migrate-ad-permissions',
    log: vi.fn(),
  }) as unknown as InvocationContext;

describe('migrate-ad-permissions dataflow', () => {
  let context: ApplicationContext;
  let invocationContext: InvocationContext;
  let info: MockInstance;
  let logError: MockInstance;
  let runPass: MockInstance<typeof MigrateAdPermissionsUseCase.runMigrationPass>;
  const originalStorage = process.env.AzureWebJobsDataflowsStorage;

  const complete = (summary: Partial<AdMigrationSummary> = {}) => ({
    data: {
      kind: 'complete' as const,
      summary: { results: [], noRegionAttorneys: [], grantedEarlier: 0, ...summary },
    },
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    process.env.AzureWebJobsDataflowsStorage = 'UseDevelopmentStorage=true';
    context = await createMockApplicationContext();
    invocationContext = makeInvocationContext();
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(context);
    info = vi.spyOn(context.logger, 'info');
    logError = vi.spyOn(context.logger, 'error');
    runPass = vi.spyOn(MigrateAdPermissionsUseCase, 'runMigrationPass');
  });

  afterEach(() => {
    if (originalStorage === undefined) delete process.env.AzureWebJobsDataflowsStorage;
    else process.env.AzureWebJobsDataflowsStorage = originalStorage;
  });

  test('should log one summary: the counts, then who failed and the No Region attorneys, then who was skipped and why and who was migrated with what', async () => {
    runPass.mockResolvedValue(
      complete({
        results: [
          {
            userId: 'okta-alex',
            userName: 'Alex',
            outcome: 'migrated',
            granted: ['Trial Attorney, Region 2 - Manhattan', 'Paralegal, Region 2 - Manhattan'],
          },
          { userId: 'okta-casey', userName: 'Casey', outcome: 'migrated', granted: ['Super User'] },
          {
            userId: 'okta-devon',
            userName: 'Devon',
            outcome: 'skipped',
            reason: 'office group without a role group',
          },
          { userId: 'okta-finley', userName: 'Finley', outcome: 'unchanged' },
          {
            userId: 'okta-gray',
            userName: 'Gray',
            outcome: 'failed',
            granted: ['Paralegal, Region 2 - Buffalo'],
          },
          { userId: 'okta-harper', userName: 'Harper', outcome: 'failed', granted: [] },
        ],
        noRegionAttorneys: [{ userId: 'okta-emery', userName: 'Emery', role: 'Trial Attorney' }],
        grantedEarlier: 4,
      }),
    );

    await handleStart({}, invocationContext);

    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      MODULE_NAME,
      'AD permissions migration complete. Migrated: 2, Unchanged: 1, Skipped: 1, Failed: 2. ' +
        'Permissions granted: 4, plus 4 by earlier passes of this run. ' +
        'Failed users: Gray (okta-gray): granted before the failure: Paralegal, Region 2 - Buffalo | Harper (okta-harper). ' +
        'No Region attorneys, offered for case assignment in every office: Emery (okta-emery): Trial Attorney. ' +
        'Skipped users: Devon (okta-devon): office group without a role group. ' +
        'Migrated users: Alex (okta-alex): Trial Attorney, Region 2 - Manhattan; Paralegal, Region 2 - Manhattan | ' +
        'Casey (okta-casey): Super User.',
    );
    expect(logError).not.toHaveBeenCalled();
  });

  test('should leave out the lists that are empty', async () => {
    runPass.mockResolvedValue(complete());

    await handleStart({}, invocationContext);

    expect(info).toHaveBeenCalledWith(
      MODULE_NAME,
      'AD permissions migration complete. Migrated: 0, Unchanged: 0, Skipped: 0, Failed: 0. ' +
        'Permissions granted: 0.',
    );
  });

  test.each([
    ['a fresh run starts from the initial state', {}, { grantedEarlier: 0 }],
    [
      'a continuation resumes from the state it carries',
      { state: { grantedEarlier: 42 } },
      { grantedEarlier: 42 },
    ],
  ])(
    'should run the pass with the handler start time when %s',
    async (_description, message, state) => {
      runPass.mockResolvedValue(complete());

      await handleStart(message, invocationContext);

      expect(runPass).toHaveBeenCalledWith(context, state, { startedAt: expect.any(Number) });
    },
  );

  test('should log an error saying to re-run when the pass fails', async () => {
    runPass.mockResolvedValue({
      error: new CamsError(MODULE_NAME, { message: 'Failed to migrate.' }),
    });

    await handleStart({}, invocationContext);

    expect(logError).toHaveBeenCalledWith(
      MODULE_NAME,
      'AD permissions migration failed; re-run the migration. Failed to migrate.',
    );
    expect(info).not.toHaveBeenCalled();
  });

  test('should register handleStart on the start queue without a dead-letter output', () => {
    const storageQueue = vi.spyOn(app, 'storageQueue').mockImplementation(() => {});

    MigrateAdPermissionsDataflow.setup();

    expect(storageQueue).toHaveBeenCalledTimes(1);
    const [name, options] = storageQueue.mock.calls[0];
    expect(name).toEqual(`${MODULE_NAME}-handleStart`);
    expect(options).toEqual(
      expect.objectContaining({ queueName: START_QUEUE_NAME, handler: handleStart }),
    );
    expect(options).not.toHaveProperty('extraOutputs');
  });

  describe('when the pass escapes because the invocation budget is spent', () => {
    let sendMessage: MockInstance;
    let fromConnectionString: MockInstance;

    beforeEach(() => {
      sendMessage = vi.fn().mockResolvedValue(undefined);
      fromConnectionString = vi
        .spyOn(StorageQueueHumbleObject, 'fromConnectionString')
        .mockReturnValue({ sendMessage } as unknown as StorageQueueHumbleObject);
      runPass.mockResolvedValue({
        data: { kind: 'escape', state: { grantedEarlier: 7 }, backoffSeconds: BACKOFF_SECONDS },
      });
    });

    test('should enqueue a continuation carrying the state on the start queue, delayed by the backoff', async () => {
      await handleStart({}, invocationContext);

      expect(fromConnectionString).toHaveBeenCalledWith(
        'UseDevelopmentStorage=true',
        START_QUEUE_NAME,
      );
      expect(sendMessage).toHaveBeenCalledWith(
        JSON.stringify({ state: { grantedEarlier: 7 } }),
        CONTINUATION_DELAY_SECONDS + BACKOFF_SECONDS,
      );
      expect(info).toHaveBeenCalledWith(
        MODULE_NAME,
        `Throttled past the invocation budget. Continuing in ${CONTINUATION_DELAY_SECONDS + BACKOFF_SECONDS}s. Granted so far: 7.`,
      );
      expect(logError).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalledWith(
        MODULE_NAME,
        expect.stringContaining('migration complete'),
      );
    });

    test('should keep the continuation message far below the 64 KB queue message limit', async () => {
      await handleStart({}, invocationContext);

      const body = sendMessage.mock.calls[0][0] as string;
      expect(Buffer.from(body).toString('base64').length).toBeLessThan(100);
    });

    test.each([
      ['an Error', new Error('Queue unavailable')],
      ['a bare value', 'Queue unavailable'],
    ])(
      'should log an error saying to re-run when the continuation cannot be enqueued (%s)',
      async (_kind, rejection) => {
        sendMessage.mockRejectedValue(rejection);

        await handleStart({}, invocationContext);

        expect(logError).toHaveBeenCalledWith(
          MODULE_NAME,
          'Continuation could not be enqueued; re-run the migration. Granted so far: 7. Queue unavailable',
        );
      },
    );

    test('should log an error when the storage connection is not configured', async () => {
      delete process.env.AzureWebJobsDataflowsStorage;

      await handleStart({}, invocationContext);

      expect(sendMessage).not.toHaveBeenCalled();
      expect(logError).toHaveBeenCalledWith(
        MODULE_NAME,
        expect.stringContaining('AzureWebJobsDataflowsStorage'),
      );
    });
  });
});
