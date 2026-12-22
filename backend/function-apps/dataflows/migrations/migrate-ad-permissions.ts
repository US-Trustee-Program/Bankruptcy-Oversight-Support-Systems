import { app, InvocationContext, output } from '@azure/functions';

import ApplicationContextCreator from '../../azure/application-context-creator';
import { buildFunctionName, buildQueueName, StartMessage } from '../dataflows-common';
import MigrateAdPermissionsUseCase, {
  AdMigrationPassOutcome,
  AdMigrationState,
  AdMigrationSummary,
  INITIAL_AD_MIGRATION_STATE,
} from '../../../lib/use-cases/user-access/migrate-ad-permissions';
import { LoggerImpl } from '../../../lib/adapters/services/logger.service';
import { StorageQueueHumbleObject } from '../../../lib/humble-objects/storage-queue-humble';
import { STORAGE_QUEUE_CONNECTION } from '../../../lib/storage-queues';
import ModuleNames from '../module-names';

const MODULE_NAME = ModuleNames.MIGRATE_AD_PERMISSIONS;

// Queues
const START = output.storageQueue({
  queueName: buildQueueName(MODULE_NAME, 'start'),
  connection: STORAGE_QUEUE_CONNECTION,
});

// Registered function names
const HANDLE_START = buildFunctionName(MODULE_NAME, 'handleStart');

/**
 * Carried by a continuation message. A fresh run is an empty start message.
 */
export type MigrateAdPermissionsMessage = StartMessage & { state?: AdMigrationState };

// Delay before a continuation resumes, on top of the backoff the use case recommends.
const CONTINUATION_DELAY_SECONDS = 30;

/**
 * handleStart
 *
 * One-time migration of AD group access to CAMS permissions (CAMS-943), run with
 * cams-role-assignments off so the team can review what it wrote before the switch. A pass backs
 * off in place when Cosmos throttles it (429). If the backoff would not fit in the invocation
 * budget, the remaining work is handed to a continuation message on the start queue. There is no
 * dead-letter queue: the run ends with one summary log entry, and every failure is logged as an
 * error for App Insights.
 * Safe to re-run: permissions the user already holds are not granted again.
 */
async function handleStart(
  message: MigrateAdPermissionsMessage,
  invocationContext: InvocationContext,
) {
  const context = await ApplicationContextCreator.getApplicationContext({ invocationContext });
  const { logger } = context;

  const outcome = await MigrateAdPermissionsUseCase.runMigrationPass(
    context,
    message.state ?? INITIAL_AD_MIGRATION_STATE,
    { startedAt: Date.now() },
  );
  if (outcome.error) {
    logger.error(
      MODULE_NAME,
      `AD permissions migration failed; re-run the migration. ${outcome.error.message}`,
    );
    return;
  }

  if (outcome.data.kind === 'escape') {
    await enqueueContinuation(outcome.data, logger);
    return;
  }

  // One trace for the whole run, so sampling keeps or drops the counts and the lists together.
  logger.info(MODULE_NAME, summaryText(outcome.data.summary));
}

function summaryText({ results, noRegionAttorneys, grantedEarlier }: AdMigrationSummary): string {
  const who = (r: { userId: string; userName: string }) => `${r.userName} (${r.userId})`;
  const migrated = results.flatMap((r) =>
    r.outcome === 'migrated' ? [`${who(r)}: ${r.granted.join('; ')}`] : [],
  );
  const skipped = results.flatMap((r) =>
    r.outcome === 'skipped' ? [`${who(r)}: ${r.reason}`] : [],
  );
  const failed = results.flatMap((r) =>
    r.outcome === 'failed'
      ? [
          r.granted.length > 0
            ? `${who(r)}: granted before the failure: ${r.granted.join('; ')}`
            : who(r),
        ]
      : [],
  );
  const unchanged = results.filter((r) => r.outcome === 'unchanged').length;
  const granted = results.reduce(
    (count, r) =>
      count + (r.outcome === 'migrated' || r.outcome === 'failed' ? r.granted.length : 0),
    0,
  );

  const list = (heading: string, items: string[]) =>
    items.length > 0 ? ` ${heading}: ${items.join(' | ')}.` : '';
  const earlier =
    grantedEarlier > 0 ? `, plus ${grantedEarlier} by earlier passes of this run` : '';
  // Application Insights truncates a long trace from the end, so the lists that exist nowhere else
  // (Failed users also have their own error entries) come before the longest one, Migrated users.
  return (
    `AD permissions migration complete. Migrated: ${migrated.length}, Unchanged: ${unchanged}, ` +
    `Skipped: ${skipped.length}, Failed: ${failed.length}. Permissions granted: ${granted}${earlier}.` +
    list('Failed users', failed) +
    list(
      'No Region attorneys, offered for case assignment in every office',
      noRegionAttorneys.map((a) => `${who(a)}: ${a.role}`),
    ) +
    list('Skipped users', skipped) +
    list('Migrated users', migrated)
  );
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function enqueueContinuation(
  escape: Extract<AdMigrationPassOutcome, { kind: 'escape' }>,
  logger: LoggerImpl,
) {
  try {
    const connectionString = process.env.AzureWebJobsDataflowsStorage;
    if (!connectionString) {
      throw new Error('Missing required environment variable: AzureWebJobsDataflowsStorage');
    }
    const delaySeconds = CONTINUATION_DELAY_SECONDS + escape.backoffSeconds;
    const continuation: MigrateAdPermissionsMessage = { state: escape.state };
    await StorageQueueHumbleObject.fromConnectionString(
      connectionString,
      START.queueName,
    ).sendMessage(JSON.stringify(continuation), delaySeconds);
    logger.info(
      MODULE_NAME,
      `Throttled past the invocation budget. Continuing in ${delaySeconds}s. Granted so far: ${escape.state.grantedEarlier}.`,
    );
  } catch (originalError) {
    logger.error(
      MODULE_NAME,
      `Continuation could not be enqueued; re-run the migration. Granted so far: ${escape.state.grantedEarlier}. ${errorText(originalError)}`,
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
