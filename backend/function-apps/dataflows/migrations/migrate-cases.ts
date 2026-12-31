import { app, InvocationContext, output } from '@azure/functions';
import { CaseSyncEvent } from '@common/cams/dataflow-events';

import { buildFunctionName, buildQueueName, RangeMessage, StartMessage } from '../dataflows-common';
import MigrateCases from '../../../lib/use-cases/dataflows/migrate-cases';
import {
  buildQueueError,
  isQueueError,
  QueueError,
} from '../../../lib/use-cases/dataflows/queue-types';
import CasesRuntimeState from '../../../lib/use-cases/dataflows/cases-runtime-state';
import ExportAndLoadCase from '../../../lib/use-cases/dataflows/export-and-load-case';
import { isNotFoundError } from '../../../lib/common-errors/not-found-error';
import { isTransientInfraError } from '../../../lib/common-errors/transient-infra-error';
import ApplicationContextCreator from '../../azure/application-context-creator';
import { STORAGE_QUEUE_CONNECTION } from '../../../lib/storage-queues';
import { filterToExtendedAscii } from '@common/cams/sanitization';
import { completeDataflowTrace } from '../../../lib/use-cases/dataflows/dataflow-telemetry';
import { ApplicationContext } from '../../../lib/adapters/types/basic';
import { handleRateLimitRetry } from '../dataflows-rate-limit';

const MODULE_NAME = 'MIGRATE-CASES';
const PAGE_SIZE = 100;

// Queues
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

const RETRY = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'retry'),
  connection: STORAGE_QUEUE_CONNECTION,
});

const HARD_STOP = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'hard-stop'),
  connection: STORAGE_QUEUE_CONNECTION,
});

// Registered function names
const HANDLE_START = buildFunctionName(MODULE_NAME, 'handleStart');
const HANDLE_PAGE = buildFunctionName(MODULE_NAME, 'handlePage');
const HANDLE_ERROR = buildFunctionName(MODULE_NAME, 'handleError');
const HANDLE_RETRY = buildFunctionName(MODULE_NAME, 'handleRetry');
const GET_CASEIDS_TO_MIGRATE = buildFunctionName(MODULE_NAME, 'getCaseIdsToMigrate');
const LOAD_MIGRATION_TABLE = buildFunctionName(MODULE_NAME, 'loadMigrationTable');
const EMPTY_MIGRATION_TABLE = buildFunctionName(MODULE_NAME, 'emptyMigrationTable');

/**
 * handleStart
 *
 * Get case Ids from ACMS identifying cases to migrate, then export, then load the cases from DXTR into CAMS.
 *
 * @param _ignore
 * @param {InvocationContext} invocationContext
 */
async function handleStart(_ignore: StartMessage, invocationContext: InvocationContext) {
  const logger = ApplicationContextCreator.getLogger(invocationContext);

  try {
    const appContext = await ApplicationContextCreator.getApplicationContext({
      invocationContext,
      logger,
    });

    const trace = appContext.observability.startTrace(appContext.invocationId);
    const migrationStartTimestamp = new Date().toISOString();
    appContext.logger.info(
      MODULE_NAME,
      `MIGRATION_CUTOFF_TIMESTAMP=${migrationStartTimestamp} — Use this as cutoffDate for resync-remaining-cases.`,
    );

    const emptied = await emptyMigrationTable(appContext);
    if (!emptied) {
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handleStart',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: 0,
          success: false,
          error: 'failed to empty migration table',
        },
      );
      return;
    }

    const count = await loadMigrationTable(appContext);
    if (count === undefined) {
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handleStart',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: 0,
          success: false,
          error: 'failed to load migration table',
        },
      );
      return;
    }

    if (count === 0) {
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handleStart',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: 0,
          success: true,
          details: { reason: 'no cases to migrate' },
        },
      );
      return;
    }

    let start = 0;
    let end = 0;

    const pages = [];
    while (end < count) {
      start = end + 1;
      end += PAGE_SIZE;
      pages.push({ start, end });
    }
    appContext.extraOutputs.set(PAGE, pages);

    await storeRuntimeState(appContext, migrationStartTimestamp);
    completeDataflowTrace(
      appContext.observability,
      trace,
      MODULE_NAME,
      'handleStart',
      appContext.logger,
      {
        documentsWritten: 0,
        documentsFailed: 0,
        success: true,
        details: { pagesQueued: String(pages.length), totalCases: String(count) },
      },
    );
  } catch (error) {
    logger.error(MODULE_NAME, 'Failed in handleStart', error);
    throw error;
  }
}

/**
 * handlePage
 *
 * Get case Ids from ACMS identifying cases to then migrate, then export, then load the cases from DXTR into CAMS.
 *
 * @param range
 * @param invocationContext
 */
async function handlePage(range: RangeMessage, invocationContext: InvocationContext) {
  const connectionString = process.env.AzureWebJobsDataflowsStorage;
  if (!connectionString) {
    throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
  }

  const logger = ApplicationContextCreator.getLogger(invocationContext);

  try {
    const appContext = await ApplicationContextCreator.getApplicationContext({
      invocationContext,
      logger,
    });

    const trace = appContext.observability.startTrace(appContext.invocationId);
    const events: CaseSyncEvent[] = await getCaseIdsToMigrate(range, appContext);

    let processedEvents: CaseSyncEvent[];
    try {
      processedEvents = await ExportAndLoadCase.exportAndLoad(appContext, events);
    } catch (error) {
      const rateLimitRetryStatus = await handleRateLimitRetry({
        error,
        message: range,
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
            documentsFailed: 1,
            success: false,
            error: 'rate-limit-retry-exhausted',
          },
        );
        return;
      }

      throw error;
    }

    const failedEvents = processedEvents.filter((event) => !!event.error);
    appContext.extraOutputs.set(DLQ, failedEvents);
    const skippedCount = processedEvents.filter((event) => event.skipped).length;
    const successCount = processedEvents.length - failedEvents.length - skippedCount;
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
    logger.error(MODULE_NAME, 'Failed in handlePage', error);
    throw error;
  }
}

async function handleError(
  event: CaseSyncEvent | QueueError,
  invocationContext: InvocationContext,
) {
  const logger = ApplicationContextCreator.getLogger(invocationContext);

  try {
    const appContext = await ApplicationContextCreator.getApplicationContext({
      invocationContext,
      logger,
    });

    const trace = appContext.observability.startTrace(appContext.invocationId);
    if (isQueueError(event)) {
      appContext.logger.error(
        MODULE_NAME,
        `Queue error from ${event.module} ${event.activityName}: ${event.error.message}`,
      );
      appContext.extraOutputs.set(HARD_STOP, [event]);
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handleError',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: 1,
          success: false,
          details: { disposition: 'job-failure' },
        },
      );
      return;
    }
    if (isNotFoundError(event.error)) {
      appContext.logger.info(
        MODULE_NAME,
        `Abandoning attempt to sync ${event.caseId}: ${event.error.message}.`,
      );
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handleError',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: 1,
          success: true,
          details: { disposition: 'abandoned' },
        },
      );
      return;
    }
    appContext.logger.info(
      MODULE_NAME,
      `Error encountered attempting to sync ${event.caseId}: ${event.error['message']}.`,
    );
    delete event.error;
    appContext.extraOutputs.set(RETRY, [event]);
    completeDataflowTrace(
      appContext.observability,
      trace,
      MODULE_NAME,
      'handleError',
      appContext.logger,
      {
        documentsWritten: 0,
        documentsFailed: 1,
        success: true,
        details: { disposition: 'queued-for-retry' },
      },
    );
  } catch (error) {
    logger.error(MODULE_NAME, 'Failed in handleError', error);
    throw error;
  }
}

async function handleRetry(event: CaseSyncEvent, invocationContext: InvocationContext) {
  const logger = ApplicationContextCreator.getLogger(invocationContext);

  try {
    const appContext = await ApplicationContextCreator.getApplicationContext({
      invocationContext,
      logger,
    });
    const trace = appContext.observability.startTrace(appContext.invocationId);

    const RETRY_LIMIT = 3;
    if (!event.retryCount) {
      event.retryCount = 1;
    } else {
      event.retryCount += 1;
    }

    if (event.retryCount > RETRY_LIMIT) {
      appContext.extraOutputs.set(HARD_STOP, [event]);
      appContext.logger.info(
        MODULE_NAME,
        `Too many attempts to sync ${filterToExtendedAscii(event.caseId)}.`,
      );
      completeDataflowTrace(
        appContext.observability,
        trace,
        MODULE_NAME,
        'handleRetry',
        appContext.logger,
        {
          documentsWritten: 0,
          documentsFailed: 1,
          success: true,
          details: { disposition: 'hard-stop', retryCount: String(event.retryCount) },
        },
      );
    } else {
      const exportResult = await ExportAndLoadCase.exportCase(appContext, event);

      if (exportResult.error) {
        event.error = exportResult.error;
        appContext.extraOutputs.set(DLQ, [event]);
        completeDataflowTrace(
          appContext.observability,
          trace,
          MODULE_NAME,
          'handleRetry',
          appContext.logger,
          {
            documentsWritten: 0,
            documentsFailed: 1,
            success: true,
            details: { disposition: 'export-failed', retryCount: String(event.retryCount) },
          },
        );
        return;
      }

      const loadResult = await ExportAndLoadCase.loadCase(
        appContext,
        event,
        exportResult.caseDetail,
      );

      if (loadResult.error) {
        event.error = loadResult.error;
        appContext.extraOutputs.set(DLQ, [event]);
        completeDataflowTrace(
          appContext.observability,
          trace,
          MODULE_NAME,
          'handleRetry',
          appContext.logger,
          {
            documentsWritten: 0,
            documentsFailed: 1,
            success: true,
            details: { disposition: 'load-failed', retryCount: String(event.retryCount) },
          },
        );
      } else if (event.appointmentPatchFailed) {
        // handleRetry never re-runs the appointment patch; HARD_STOP records the failure.
        appContext.extraOutputs.set(HARD_STOP, [event]);
        appContext.logger.warn(
          MODULE_NAME,
          `Synced ${filterToExtendedAscii(event.caseId)}, but its appointment case fields were not updated.`,
        );
        completeDataflowTrace(
          appContext.observability,
          trace,
          MODULE_NAME,
          'handleRetry',
          appContext.logger,
          {
            documentsWritten: 1,
            documentsFailed: 1,
            success: true,
            details: {
              disposition: 'appointment-patch-failed',
              retryCount: String(event.retryCount),
            },
          },
        );
      } else {
        appContext.logger.info(
          MODULE_NAME,
          `Successfully retried to sync ${filterToExtendedAscii(event.caseId)}.`,
        );
        completeDataflowTrace(
          appContext.observability,
          trace,
          MODULE_NAME,
          'handleRetry',
          appContext.logger,
          {
            documentsWritten: 1,
            documentsFailed: 0,
            success: true,
            details: { disposition: 'retry-succeeded', retryCount: String(event.retryCount) },
          },
        );
      }
    }
  } catch (error) {
    logger.error(MODULE_NAME, 'Failed in handleRetry', error);
    throw error;
  }
}

/**
 * loadMigrationTable
 *
 * @param appContext
 * @returns
 */
async function loadMigrationTable(appContext: ApplicationContext): Promise<number | undefined> {
  const result = await MigrateCases.loadMigrationTable(appContext);
  if (result.error) {
    appContext.extraOutputs.set(
      DLQ,
      buildQueueError(result.error, MODULE_NAME, LOAD_MIGRATION_TABLE),
    );
    return undefined;
  }
  return result.data;
}

/**
 * emptyMigrationTable
 *
 * @param appContext
 */
async function emptyMigrationTable(appContext: ApplicationContext) {
  const result = await MigrateCases.emptyMigrationTable(appContext);
  if (result.error) {
    appContext.extraOutputs.set(
      DLQ,
      buildQueueError(result.error, MODULE_NAME, EMPTY_MIGRATION_TABLE),
    );
    return false;
  }
  return true;
}

/**
 * getCaseIdsToMigrate
 *
 * @param params
 * @param appContext
 * @returns
 */
async function getCaseIdsToMigrate(
  params: {
    start: number;
    end: number;
  },
  appContext: ApplicationContext,
): Promise<CaseSyncEvent[]> {
  const { start, end } = params;
  const result = await MigrateCases.getPageOfCaseEvents(appContext, start, end);

  if (result.error) {
    appContext.extraOutputs.set(
      DLQ,
      buildQueueError(result.error, MODULE_NAME, GET_CASEIDS_TO_MIGRATE),
    );
    return [];
  }

  return result.events;
}

/**
 * storeRuntimeState
 *
 * Wrapper for CasesRuntimeState.storeRuntimeState that does not rethrow. Rethrowing would stop
 * handleStart before the PAGE output is delivered, and the queue retry would return early because
 * the migration table is already loaded, stalling the migration. The shared function logs
 * non-transient failures before rethrowing, and rethrows transient ones unlogged, so this wrapper
 * logs only the transient case to avoid a duplicate entry.
 *
 * @param appContext
 * @param syncDate
 * @returns
 */
async function storeRuntimeState(appContext: ApplicationContext, syncDate: string) {
  try {
    await CasesRuntimeState.storeRuntimeState(appContext, syncDate, syncDate);
  } catch (error) {
    if (isTransientInfraError(error)) {
      appContext.logger.warn(
        MODULE_NAME,
        `Failed to store runtime state; migration continues. ${(error as Error).message}`,
      );
    }
  }
}

function setup() {
  app.storageQueue(HANDLE_START, {
    connection: STORAGE_QUEUE_CONNECTION,
    queueName: START.queueName,
    handler: handleStart,
    extraOutputs: [PAGE, DLQ],
  });

  app.storageQueue(HANDLE_PAGE, {
    connection: STORAGE_QUEUE_CONNECTION,
    queueName: PAGE.queueName,
    handler: handlePage,
    extraOutputs: [DLQ],
  });

  app.storageQueue(HANDLE_ERROR, {
    connection: STORAGE_QUEUE_CONNECTION,
    queueName: DLQ.queueName,
    handler: handleError,
    extraOutputs: [RETRY, HARD_STOP],
  });

  app.storageQueue(HANDLE_RETRY, {
    connection: STORAGE_QUEUE_CONNECTION,
    queueName: RETRY.queueName,
    handler: handleRetry,
    extraOutputs: [DLQ, HARD_STOP],
  });
}

export { handleStart, handlePage, handleError, handleRetry };
export default {
  MODULE_NAME,
  setup,
};
