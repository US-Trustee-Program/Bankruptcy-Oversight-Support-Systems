import { app, InvocationContext } from '@azure/functions';
import ContextCreator from '../azure/application-context-creator';
import ModuleNames from './module-names';
import { buildFunctionName } from './dataflows-common';
import {
  HEAL_SENTINEL_CASE_APPOINTMENTS_QUEUE,
  HEAL_SENTINEL_CASE_APPOINTMENTS_DLQ,
} from '../../lib/storage-queues';
import { completeDataflowTrace } from '../../lib/use-cases/dataflows/dataflow-telemetry';
import {
  DEFAULT_INVOCATION_BUDGET_MS,
  shouldEscape,
} from '../../lib/use-cases/dataflows/invocation-budget';
import { handleRateLimitRetry } from './dataflows-rate-limit';
import HealSentinelCaseAppointmentsUseCase from '../../lib/use-cases/dataflows/heal-sentinel-case-appointments';
import { HealSentinelCaseAppointmentsMessage } from '@common/cams/dataflow-events';
import { StorageQueueHumbleObject } from '../../lib/humble-objects/storage-queue-humble';

const MODULE_NAME = ModuleNames.HEAL_SENTINEL_CASE_APPOINTMENTS;
const HANDLE_HEAL = buildFunctionName(MODULE_NAME, 'handleHeal');

const HEAL = HEAL_SENTINEL_CASE_APPOINTMENTS_QUEUE;
const DLQ = HEAL_SENTINEL_CASE_APPOINTMENTS_DLQ;

// Sentinels fetched and healed per page. The cursor advances every page regardless of how many
// rows resolve, so an unresolvable run of sentinels can never stall progress through the rest of
// the collection (see HealSentinelCaseAppointmentsUseCase.healPage's doc comment). Pages are
// healed serially; this only bounds how much work is re-done if a page is retried.
const HEAL_PAGE_SIZE = 500;

/**
 * handleHeal
 *
 * Queue-trigger mechanics only (dequeue, page loop, requeue, rate-limit retry, telemetry) —
 * mirrors trustee-verification-remap.ts's split, which keeps this layer free of the actual
 * healing business rules (resolution lookup, upsert-then-delete ordering, idempotency
 * invariants). Those live in HealSentinelCaseAppointmentsUseCase.healPage.
 *
 * One invocation pages through the sentinels (one use case instance, so the professional-id
 * mapping is read once) until a page comes back empty, which ends the run, or the invocation time
 * budget is nearly spent, which requeues a single continuation carrying the cursor. A one-time
 * run is expected to span several invocations.
 *
 * Started manually by sending an initial message to the HEAL queue (same on-demand convention as
 * trustee-verification-remap) — there is no timer trigger. Re-run
 * as needed as trustee-professional-ids mapping data improves.
 */
async function handleHeal(
  message: HealSentinelCaseAppointmentsMessage,
  invocationContext: InvocationContext,
): Promise<void> {
  const connectionString = process.env.AzureWebJobsDataflowsStorage;
  if (!connectionString) {
    throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
  }

  const context = await ContextCreator.getApplicationContext({ invocationContext });
  const trace = context.observability.startTrace(invocationContext.invocationId);

  const startedAt = Date.now();
  // The cursor of the last page that finished: where a rate-limit retry resumes from.
  let cursor: string | null = message.lastId ?? null;
  let documentsWritten = 0;
  let documentsFailed = 0;
  let pagesProcessed = 0;
  let slowestPageMs = 0;
  let continuationQueued = false;

  try {
    const useCase = new HealSentinelCaseAppointmentsUseCase(context);

    while (true) {
      const pageStartedAt = Date.now();
      const page = await useCase.healPage(cursor, HEAL_PAGE_SIZE);
      slowestPageMs = Math.max(slowestPageMs, Date.now() - pageStartedAt);
      documentsWritten += page.documentsWritten;
      documentsFailed += page.documentsFailed;
      pagesProcessed++;

      // An empty page means every sentinel has been passed; the run is over.
      if (page.nextLastId === null) break;
      cursor = page.nextLastId;

      if (shouldEscape(startedAt, DEFAULT_INVOCATION_BUDGET_MS, slowestPageMs)) {
        const queueClient = StorageQueueHumbleObject.fromConnectionString(
          connectionString,
          HEAL.queueName,
        );
        // Only the cursor: retryCount/firstAttemptAt set by handleRateLimitRetry on this message
        // belong to this invocation, and would shorten every later invocation's retry budget.
        const continuation: HealSentinelCaseAppointmentsMessage = { lastId: cursor };
        await queueClient.sendMessage(JSON.stringify(continuation));
        continuationQueued = true;
        break;
      }
    }

    context.logger.info(
      MODULE_NAME,
      `Healed ${documentsWritten} sentinel appointment(s) over ${pagesProcessed} page(s) (${documentsFailed} failed); ${continuationQueued ? 'requeued to continue.' : 'no sentinels remain past the cursor.'}`,
    );

    completeDataflowTrace(context.observability, trace, MODULE_NAME, 'handleHeal', context.logger, {
      documentsWritten,
      documentsFailed,
      success: true,
      details: {
        pagesProcessed: String(pagesProcessed),
        continuationQueued: String(continuationQueued),
      },
    });
  } catch (error) {
    // Resume from the last finished page. Once any page has finished, the retry budget starts
    // over: the prior retries belonged to an earlier stretch of the run.
    const progressed = cursor !== (message.lastId ?? null);
    const retryMessage: HealSentinelCaseAppointmentsMessage = progressed
      ? { lastId: cursor }
      : message;
    const rateLimitRetryStatus = await handleRateLimitRetry({
      error,
      message: retryMessage,
      checkQueueName: HEAL.queueName,
      dlqOutput: DLQ,
      context,
      moduleName: MODULE_NAME,
      activityName: 'handleHeal',
      connectionString,
    });

    if (rateLimitRetryStatus === 'retried') {
      completeDataflowTrace(
        context.observability,
        trace,
        MODULE_NAME,
        'handleHeal',
        context.logger,
        {
          documentsWritten,
          documentsFailed,
          success: false,
          error: 'rate-limited-requeued',
        },
      );
      return;
    }

    if (rateLimitRetryStatus === 'exhausted') {
      completeDataflowTrace(
        context.observability,
        trace,
        MODULE_NAME,
        'handleHeal',
        context.logger,
        {
          documentsWritten,
          documentsFailed: documentsFailed + 1,
          success: false,
          error: 'rate-limit-retry-exhausted',
        },
      );
      return;
    }

    throw error;
  }
}

function setup() {
  app.storageQueue(HANDLE_HEAL, {
    connection: HEAL.connection,
    queueName: HEAL.queueName,
    extraOutputs: [DLQ],
    handler: handleHeal,
  });
}

export { handleHeal };
export default {
  MODULE_NAME,
  setup,
};
