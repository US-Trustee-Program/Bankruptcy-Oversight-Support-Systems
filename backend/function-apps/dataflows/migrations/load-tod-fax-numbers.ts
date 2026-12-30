import { app, InvocationContext, output } from '@azure/functions';

import ApplicationContextCreator from '../../azure/application-context-creator';
import { buildFunctionName, buildQueueName, StartMessage } from '../dataflows-common';
import LoadTodFaxNumbersUseCase, {
  FaxLoadPassOutcome,
  FaxLoadState,
  INITIAL_FAX_LOAD_STATE,
} from '../../../lib/use-cases/dataflows/load-tod-fax-numbers';
import { LoggerImpl } from '../../../lib/adapters/services/logger.service';
import { StorageQueueHumbleObject } from '../../../lib/humble-objects/storage-queue-humble';
import { STORAGE_QUEUE_CONNECTION } from '../../../lib/storage-queues';
import ModuleNames from '../module-names';

const MODULE_NAME = ModuleNames.LOAD_TOD_FAX_NUMBERS;

const START = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'start'),
  connection: STORAGE_QUEUE_CONNECTION,
});

const HANDLE_START = buildFunctionName(MODULE_NAME, 'handleStart');

/** Carried by a continuation message. A fresh run is an empty start message. */
type LoadTodFaxNumbersMessage = StartMessage & { state?: FaxLoadState };

// Delay before a continuation resumes, on top of the backoff the use case recommends.
const CONTINUATION_DELAY_SECONDS = 30;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * One-time load of trustee fax numbers from TOD into empty public Fax numbers (CAMS-998). A pass
 * that Cosmos throttles past the invocation budget hands the rest to a continuation message on the
 * start queue. Safe to re-run: numbers already in CAMS are left unchanged. Operating instructions
 * are in docs/operations/load-tod-fax-numbers.md.
 */
async function handleStart(
  message: LoadTodFaxNumbersMessage,
  invocationContext: InvocationContext,
) {
  const context = await ApplicationContextCreator.getApplicationContext({ invocationContext });
  const { logger } = context;

  const outcome = await LoadTodFaxNumbersUseCase.runLoadPass(
    context,
    message.state ?? INITIAL_FAX_LOAD_STATE,
    { startedAt: Date.now() },
  );
  if (outcome.error) {
    logger.error(MODULE_NAME, `TOD fax load stopped. ${outcome.error.message}`);
    return;
  }

  if (outcome.data.kind === 'escape') {
    await enqueueContinuation(outcome.data, logger);
    return;
  }

  const { results, counts } = outcome.data;

  let reportNote = '';
  try {
    const location = await LoadTodFaxNumbersUseCase.writeReviewReport(context, results);
    reportNote = ` Review list: ${location}`;
  } catch (originalError) {
    logger.error(MODULE_NAME, `The review list could not be written. ${errorText(originalError)}`);
  }

  // One trace for the whole run, so sampling keeps or drops all of it together. Only IDs are
  // logged; the review list carries names and fax numbers.
  const idsWith = (label: string, wanted: 'failed' | 'savedMeanwhile') => {
    const ids = results.filter((r) => r.outcome === wanted).map((r) => r.trusteeId);
    return ids.length > 0 ? ` ${label}: ${ids.join(', ')}.` : '';
  };
  logger.info(
    MODULE_NAME,
    `TOD fax load complete. Loaded: ${counts.loaded}, History added: ${counts.historyAdded}, ` +
      `Loaded earlier: ${counts.loadedEarlier}, Already had a fax: ${counts.alreadyHadFax}, ` +
      `To review: ${counts.review}, Unusable in TOD: ${counts.unusable}, No fax in TOD: ${counts.noTodFax}, ` +
      `TOD record missing: ${counts.todRecordMissing}, Not from TOD: ${counts.notFromTod}, ` +
      `Saved during the load: ${counts.savedMeanwhile}, Failed: ${counts.failed}.` +
      idsWith('Failed trustees', 'failed') +
      idsWith('Trustees saved during the load', 'savedMeanwhile') +
      reportNote,
  );
}

async function enqueueContinuation(
  escape: Extract<FaxLoadPassOutcome, { kind: 'escape' }>,
  logger: LoggerImpl,
) {
  const { loaded } = escape.state;
  try {
    const connectionString = process.env.AzureWebJobsDataflowsStorage;
    if (!connectionString) {
      throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
    }
    const delaySeconds = CONTINUATION_DELAY_SECONDS + escape.backoffSeconds;
    const continuation: LoadTodFaxNumbersMessage = { state: escape.state };
    await StorageQueueHumbleObject.fromConnectionString(
      connectionString,
      START.queueName,
    ).sendMessage(JSON.stringify(continuation), delaySeconds);
    logger.info(
      MODULE_NAME,
      `Throttled past the invocation budget. Continuing in ${delaySeconds}s. Loaded so far: ${loaded}.`,
    );
  } catch (originalError) {
    logger.error(
      MODULE_NAME,
      `TOD fax load stopped: the continuation could not be enqueued. Run it again. Loaded so far: ${loaded}. ${errorText(originalError)}`,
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
