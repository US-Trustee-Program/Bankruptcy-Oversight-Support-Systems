import { app, InvocationContext, output } from '@azure/functions';
import ContextCreator from '../../azure/application-context-creator';

import {
  buildFunctionName,
  buildQueueName,
  buildStartQueueTimerTrigger,
  StartMessage,
} from '../dataflows-common';
import SyncCases from '../../../lib/use-cases/dataflows/sync-cases';
import CasesRuntimeState from '../../../lib/use-cases/dataflows/cases-runtime-state';
import ExportAndLoadCase from '../../../lib/use-cases/dataflows/export-and-load-case';
import { buildQueueError } from '../../../lib/use-cases/dataflows/queue-types';
import { FIX_QUEUE_NAME } from '../migrations/division-change-cleanup';
import { SyncCasesPageMessage } from '@common/cams/dataflow-events';
import type { ApplicationContext } from '../../../lib/adapters/types/basic';
import { STORAGE_QUEUE_CONNECTION } from '../../../lib/storage-queues';
import factory from '../../../lib/factory';
import { completeDataflowTrace } from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import { handleRateLimitRetry } from '../dataflows-rate-limit';
import { getCamsError } from '../../../lib/common-errors/error-utilities';
import { StorageQueueHumbleObject } from '../../../lib/humble-objects/storage-queue-humble';

const MODULE_NAME = 'SYNC-CASES';
const PAGE_SIZE = 100;

type SyncCasesStartMessage = StartMessage & {
  lastSyncDate?: string;
  retryCount?: number;
  firstAttemptAt?: string;
};

const START = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'start'),
  connection: STORAGE_QUEUE_CONNECTION,
});

const PAGE = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'page'),
  connection: STORAGE_QUEUE_CONNECTION,
});

const DLQ = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'dlq'),
  connection: STORAGE_QUEUE_CONNECTION,
});

const FIX = output.storageQueue({
  queueName: FIX_QUEUE_NAME,
  connection: STORAGE_QUEUE_CONNECTION,
});

// Registered function names
const HANDLE_START = buildFunctionName(MODULE_NAME, 'handleStart');
const HANDLE_PAGE = buildFunctionName(MODULE_NAME, 'handlePage');
const HANDLE_PAGE_POISON = buildFunctionName(MODULE_NAME, 'handlePagePoison');
const TIMER_TRIGGER = buildFunctionName(MODULE_NAME, 'timerTrigger');

/**
 * handleStart
 *
 * Export and load changed cases from DXTR into CAMS.
 *
 * @param {SyncCasesStartMessage} startMessage
 * @param {InvocationContext} invocationContext
 */
async function handleStart(
  startMessage: SyncCasesStartMessage,
  invocationContext: InvocationContext,
) {
  const logger = ContextCreator.getLogger(invocationContext);
  const observability = factory.getObservability(logger);
  const trace = observability.startTrace(invocationContext.invocationId);
  const connectionString = process.env.AzureWebJobsDataflowsStorage ?? '';
  let context: ApplicationContext | undefined;
  try {
    if (!connectionString) {
      throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
    }
    context = await ContextCreator.getApplicationContext({
      invocationContext,
      observability,
    });
    const { events, lastCasesSyncDate, lastTransactionsSyncDate } = await SyncCases.getCaseIds(
      context,
      startMessage.lastSyncDate,
    );

    if (!events.length) {
      completeDataflowTrace(observability, trace, MODULE_NAME, 'handleStart', logger, {
        documentsWritten: 0,
        documentsFailed: 0,
        success: true,
      });
      return;
    }

    let start = 0;
    let end = 0;

    const pages: SyncCasesPageMessage[] = [];
    while (end < events.length) {
      start = end;
      end += PAGE_SIZE;
      pages.push({ events: events.slice(start, end) });
    }

    // Send pages directly rather than through the PAGE output binding, which is only
    // delivered after this function returns. The sync dates must not be stored until
    // every page is on the queue, or a failed delivery would skip these cases for good.
    const queueClient = StorageQueueHumbleObject.fromConnectionString(
      connectionString,
      PAGE.queueName,
    );
    for (const page of pages) {
      await queueClient.sendMessage(JSON.stringify(page));
    }

    await CasesRuntimeState.storeRuntimeState(context, lastCasesSyncDate, lastTransactionsSyncDate);
    completeDataflowTrace(observability, trace, MODULE_NAME, 'handleStart', logger, {
      documentsWritten: 0,
      documentsFailed: 0,
      success: true,
      details: { pagesQueued: String(pages.length), totalEvents: String(events.length) },
    });
  } catch (originalError) {
    if (context) {
      const rateLimitRetryStatus = await handleRateLimitRetry({
        error: originalError,
        message: startMessage,
        checkQueueName: START.queueName,
        dlqOutput: DLQ,
        context,
        moduleName: MODULE_NAME,
        activityName: 'handleStart',
        connectionString,
      });

      if (rateLimitRetryStatus === 'retried') {
        completeDataflowTrace(observability, trace, MODULE_NAME, 'handleStart', logger, {
          documentsWritten: 0,
          documentsFailed: 0,
          success: false,
          error: 'rate-limited-requeued',
        });
        return;
      }

      if (rateLimitRetryStatus === 'exhausted') {
        completeDataflowTrace(observability, trace, MODULE_NAME, 'handleStart', logger, {
          documentsWritten: 0,
          documentsFailed: 1,
          success: false,
          error: 'rate-limit-retry-exhausted',
        });
        return;
      }
    }

    const message = originalError instanceof Error ? originalError.message : String(originalError);
    const camsError = getCamsError(originalError as Error, MODULE_NAME, message);
    logger.camsError(camsError);
    completeDataflowTrace(observability, trace, MODULE_NAME, 'handleStart', logger, {
      documentsWritten: 0,
      documentsFailed: 0,
      success: false,
      error: camsError.message,
    });
    invocationContext.extraOutputs.set(DLQ, buildQueueError(camsError, MODULE_NAME, HANDLE_START));
  }
}

/**
 * handlePage
 *
 * @param {SyncCasesPageMessage} message
 * @param {InvocationContext} invocationContext
 */
async function handlePage(message: SyncCasesPageMessage, invocationContext: InvocationContext) {
  const connectionString = process.env.AzureWebJobsDataflowsStorage;
  if (!connectionString) {
    throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
  }

  const { events } = message;
  const appContext = await ContextCreator.getApplicationContext({ invocationContext });
  const trace = appContext.observability.startTrace(invocationContext.invocationId);

  try {
    const processedEvents = await ExportAndLoadCase.exportAndLoad(appContext, events);

    const divisionChanges = processedEvents
      .filter((event) => event.divisionChange !== undefined)
      .map((event) => event.divisionChange!);

    if (divisionChanges.length > 0) {
      invocationContext.extraOutputs.set(FIX, divisionChanges);
      appContext.logger.info(
        MODULE_NAME,
        `Queued ${divisionChanges.length} division changes to FIX`,
      );
    }

    const failedEvents = processedEvents.filter((event) => !!event.error);
    invocationContext.extraOutputs.set(DLQ, failedEvents);
    const successCount = processedEvents.length - failedEvents.length;
    completeDataflowTrace(
      appContext.observability,
      trace,
      MODULE_NAME,
      'handlePage',
      appContext.logger,
      {
        documentsWritten: successCount,
        documentsFailed: failedEvents.length,
        success: true,
        details: { totalEvents: String(events.length) },
      },
    );
  } catch (error) {
    const rateLimitRetryStatus = await handleRateLimitRetry({
      error,
      message,
      checkQueueName: PAGE.queueName,
      dlqOutput: DLQ,
      context: appContext,
      moduleName: MODULE_NAME,
      activityName: 'handlePage',
      connectionString,
    });

    if (rateLimitRetryStatus === 'retried') {
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handlePage',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: 0,
          success: false,
          error: 'rate-limited-requeued',
        },
      );
      return;
    }

    if (rateLimitRetryStatus === 'exhausted') {
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handlePage',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: events.length,
          success: false,
          error: 'rate-limit-retry-exhausted',
        },
      );
      return;
    }

    throw error;
  }
}

async function handlePagePoison(
  message: Record<string, unknown>,
  invocationContext: InvocationContext,
) {
  const context = await ContextCreator.getApplicationContext({ invocationContext });
  const { logger } = context;
  const trace = context.observability.startTrace(invocationContext.invocationId);

  const events = (message as Partial<SyncCasesPageMessage> | null)?.events;
  const caseIds = (Array.isArray(events) ? events : []).map((event) => event?.caseId);
  logger.error(MODULE_NAME, `Poison message on page queue, case IDs: ${JSON.stringify(caseIds)}`);
  invocationContext.extraOutputs.set(DLQ, [
    {
      ...buildQueueError(
        getCamsError(new Error('poison-message'), MODULE_NAME, 'handlePagePoison'),
        MODULE_NAME,
        'handlePagePoison',
      ),
      caseIds,
    },
  ]);
  completeDataflowTrace(context.observability, trace, MODULE_NAME, 'handlePagePoison', logger, {
    documentsWritten: 0,
    documentsFailed: caseIds.length || 1,
    success: false,
    error: 'poison-message',
  });
}

function setup() {
  app.storageQueue(HANDLE_START, {
    connection: START.connection,
    queueName: START.queueName,
    extraOutputs: [DLQ],
    handler: handleStart,
  });

  app.storageQueue(HANDLE_PAGE, {
    connection: PAGE.connection,
    queueName: PAGE.queueName,
    extraOutputs: [DLQ, FIX],
    handler: handlePage,
  });

  app.storageQueue(HANDLE_PAGE_POISON, {
    connection: PAGE.connection,
    queueName: `${PAGE.queueName}-poison`,
    extraOutputs: [DLQ],
    handler: handlePagePoison,
  });

  app.timer(TIMER_TRIGGER, {
    schedule: '0 30 9 * * *',
    extraOutputs: [START],
    handler: buildStartQueueTimerTrigger(MODULE_NAME, START),
  });
}

export { handleStart, handlePage, handlePagePoison };
export default {
  MODULE_NAME,
  setup,
};
