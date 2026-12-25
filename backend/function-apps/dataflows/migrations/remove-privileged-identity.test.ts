import { describe, test, expect, vi, beforeEach, MockInstance } from 'vitest';
import { app, InvocationContext } from '@azure/functions';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { ApplicationContext } from '../../../lib/adapters/types/basic';
import { createMockApplicationContext } from '../../../lib/testing/testing-utilities';
import RemovePrivilegedIdentityUseCase from '../../../lib/use-cases/user-access/remove-privileged-identity';
import { STORAGE_QUEUE_CONNECTION } from '../../../lib/storage-queues';
import RemovePrivilegedIdentityDataflow, { handleStart } from './remove-privileged-identity';

const MODULE_NAME = 'REMOVE-PRIVILEGED-IDENTITY';

describe('remove-privileged-identity dataflow', () => {
  const invocationContext = {
    invocationId: 'test-id',
    functionName: 'remove-privileged-identity',
    log: vi.fn(),
  } as unknown as InvocationContext;
  let context: ApplicationContext;
  let info: MockInstance;
  let logError: MockInstance;
  let removeFromEveryone: MockInstance<typeof RemovePrivilegedIdentityUseCase.removeFromEveryone>;

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    vi.spyOn(ApplicationContextCreator, 'getApplicationContext').mockResolvedValue(context);
    info = vi.spyOn(context.logger, 'info');
    logError = vi.spyOn(context.logger, 'error');
    removeFromEveryone = vi.spyOn(RemovePrivilegedIdentityUseCase, 'removeFromEveryone');
  });

  test('should log how many were removed, how many failed and how many people still hold it', async () => {
    removeFromEveryone.mockResolvedValue({ removed: 5, failed: 2, stillHolding: 1 });

    await handleStart({}, invocationContext);

    expect(removeFromEveryone).toHaveBeenCalledExactlyOnceWith(context);
    expect(info).toHaveBeenCalledExactlyOnceWith(
      MODULE_NAME,
      'Privileged Identity cleanup complete. Removed: 5, Failed: 2, People who still hold it: 1.',
    );
    expect(logError).not.toHaveBeenCalled();
  });

  test('should log an error saying to run it again, and not throw, when the run fails', async () => {
    removeFromEveryone.mockRejectedValue(new Error('cosmos unavailable'));

    await handleStart({}, invocationContext);

    expect(logError).toHaveBeenCalledExactlyOnceWith(
      MODULE_NAME,
      'Privileged Identity cleanup failed; fix the cause and run it again. cosmos unavailable',
    );
    expect(info).not.toHaveBeenCalled();
  });

  test('should register handleStart on the start queue', () => {
    const storageQueue = vi.spyOn(app, 'storageQueue').mockImplementation(() => {});

    RemovePrivilegedIdentityDataflow.setup();

    expect(storageQueue).toHaveBeenCalledExactlyOnceWith(
      `${MODULE_NAME}-handleStart`,
      expect.objectContaining({
        // The queue the runbook tells people to use.
        queueName: 'remove-privileged-identity-start',
        connection: STORAGE_QUEUE_CONNECTION,
        handler: handleStart,
      }),
    );
  });
});
