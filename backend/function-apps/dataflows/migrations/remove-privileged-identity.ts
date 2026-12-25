import { app, InvocationContext, output } from '@azure/functions';

import ApplicationContextCreator from '../../azure/application-context-creator';
import { buildFunctionName, buildQueueName, StartMessage } from '../dataflows-common';
import RemovePrivilegedIdentityUseCase from '../../../lib/use-cases/user-access/remove-privileged-identity';
import { STORAGE_QUEUE_CONNECTION } from '../../../lib/storage-queues';
import ModuleNames from '../module-names';

const MODULE_NAME = ModuleNames.REMOVE_PRIVILEGED_IDENTITY;

// Queues
const START = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'start'),
  connection: STORAGE_QUEUE_CONNECTION,
});

// Registered function names
const HANDLE_START = buildFunctionName(MODULE_NAME, 'handleStart');

/**
 * handleStart
 *
 * One-time removal of the Privileged Identity User permission from everyone (CAMS-1002). See
 * docs/operations/remove-privileged-identity.md. A failed cleanup is logged, not thrown, so the
 * queue does not retry it: someone fixes the cause and starts it again. Safe to re-run.
 */
async function handleStart(_message: StartMessage, invocationContext: InvocationContext) {
  const context = await ApplicationContextCreator.getApplicationContext({ invocationContext });
  const { logger } = context;
  try {
    const { removed, failed, stillHolding } =
      await RemovePrivilegedIdentityUseCase.removeFromEveryone(context);
    logger.info(
      MODULE_NAME,
      `Privileged Identity cleanup complete. Removed: ${removed}, Failed: ${failed}, ` +
        `People who still hold it: ${stillHolding}.`,
    );
  } catch (originalError) {
    logger.error(
      MODULE_NAME,
      `Privileged Identity cleanup failed; fix the cause and run it again. ${originalError.message}`,
    );
  }
}

function setup() {
  app.storageQueue(HANDLE_START, {
    connection: STORAGE_QUEUE_CONNECTION,
    queueName: START.queueName,
    handler: handleStart,
  });
}

export { handleStart };
export default {
  MODULE_NAME,
  setup,
};
