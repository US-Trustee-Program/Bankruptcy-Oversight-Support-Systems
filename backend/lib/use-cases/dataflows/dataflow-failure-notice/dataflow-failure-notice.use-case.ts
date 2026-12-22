import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import {
  FailureNoticeSendResult,
  FailureQueueScan,
  ObjectStorageGateway,
} from '../../gateways.types';
import {
  clearDataflowFailureNoticeFailure,
  getSystemConfig,
  recordDataflowFailureNoticeFailure,
} from '../../admin/system-config';
import { isReportedFailureQueue } from './failure-queues';
import { formatFailureNotice, groupFailures, QueueScan } from './failure-notice';
import {
  failureRecordDay,
  failureRecordName,
  FAILURE_RECORD_CONTAINER,
  newRecordLines,
  recordedMessageIds,
} from './failure-records';

const MODULE_NAME = 'DATAFLOW-FAILURE-NOTICE';
export const MAX_MESSAGES_PER_QUEUE = 2000;

type DataflowFailureNoticeOutcome =
  | 'disabled'
  | 'not-configured'
  | 'invalid-url'
  | 'empty'
  | 'sent'
  | 'send-failed'
  | 'capture-failed'
  | 'read-failed'
  | 'list-failed';

export type DataflowFailureNoticeSummary = {
  outcome: DataflowFailureNoticeOutcome;
  messages: number;
};

export class DataflowFailureNoticeUseCase {
  async run(context: ApplicationContext): Promise<DataflowFailureNoticeSummary> {
    const config = await getSystemConfig(context);
    if (!config.dataflowFailureNoticeEnabled) {
      return { outcome: 'disabled', messages: 0 };
    }

    const gateway = factory.getFailureNoticeGateway(
      context,
      config.dataflowFailureNoticeWebhookUrl,
    );
    const configStatus = gateway.configStatus();
    if (configStatus === 'not-configured') {
      return { outcome: 'not-configured', messages: 0 };
    }
    if (configStatus === 'invalid-url') {
      context.logger.error(MODULE_NAME, 'Slack webhook URL is invalid; no notice sent.');
      return { outcome: 'invalid-url', messages: 0 };
    }

    const queueGateway = factory.getFailureQueueGateway(context);
    let queueNames: string[];
    try {
      queueNames = (await queueGateway.listQueues()).filter(isReportedFailureQueue).sort();
    } catch (error) {
      context.logger.error(
        MODULE_NAME,
        `Failure queues could not be listed: ${(error as Error).message}`,
      );
      await recordDataflowFailureNoticeFailure(context, 'list', describeListFailure(error));
      return { outcome: 'list-failed', messages: 0 };
    }
    const scans: QueueScan[] = [];
    const unreadable: string[] = [];
    for (const queue of queueNames) {
      let scan: FailureQueueScan;
      try {
        scan = await queueGateway.scanQueue(queue, MAX_MESSAGES_PER_QUEUE);
      } catch (error) {
        // An unreadable queue must not stop the notice for the others.
        context.logger.error(
          MODULE_NAME,
          `Queue ${queue} could not be read: ${(error as Error).message}`,
        );
        unreadable.push(queue);
        scan = { messages: [], complete: false };
      }
      if (!scan.complete && !unreadable.includes(queue)) {
        context.logger.info(
          MODULE_NAME,
          scan.messages.length >= MAX_MESSAGES_PER_QUEUE
            ? `Queue ${queue} has more than ${MAX_MESSAGES_PER_QUEUE} messages; only the first ${MAX_MESSAGES_PER_QUEUE} are read this run. The rest are read on a later run.`
            : `Queue ${queue} was not read in full this run; the rest are read on a later run.`,
        );
      }
      scans.push({ queue, ...scan });
    }

    const readFailure = unreadable.length > 0 ? `${unreadable.length} failure queue(s)` : undefined;

    const groups = groupFailures(scans);
    if (groups.length === 0) {
      if (readFailure) {
        await recordDataflowFailureNoticeFailure(context, 'read', readFailure);
        return { outcome: 'read-failed', messages: 0 };
      }
      await clearDataflowFailureNoticeFailure(context);
      return { outcome: 'empty', messages: 0 };
    }
    const messages = groups.reduce((total, group) => total + group.count, 0);

    const day = failureRecordDay(new Date());
    const recordName = failureRecordName(day);
    const recordLocation = `${FAILURE_RECORD_CONTAINER}/${recordName}`;
    try {
      await keepMessages(factory.getObjectStorageGateway(context), day, scans);
    } catch (error) {
      context.logger.error(
        MODULE_NAME,
        `Failed messages could not be saved to ${recordLocation} (${(error as Error).message}): ${messages} messages across ${groups.length} queue(s). No notice was sent and the messages stay in their queues.`,
      );
      await recordDataflowFailureNoticeFailure(context, 'capture', describeListFailure(error));
      return { outcome: 'capture-failed', messages };
    }

    const result = await gateway.send(
      formatFailureNotice(
        groups,
        recordLocation,
        context.config.get('siteName') as string | undefined,
      ),
    );
    if (result.sent === false) {
      const reason = describeSendFailure(result);
      context.logger.error(
        MODULE_NAME,
        `Failure notice was not sent to ${gateway.destination} (${reason}): ${messages} messages across ${groups.length} queue(s). The messages stay in their queues and the next run will try again.`,
      );
      await recordDataflowFailureNoticeFailure(context, 'send', reason);
      return { outcome: 'send-failed', messages };
    }

    await removeFromQueues(context, queueGateway, scans);

    if (readFailure) {
      await recordDataflowFailureNoticeFailure(context, 'read', readFailure);
      return { outcome: 'read-failed', messages };
    }
    await clearDataflowFailureNoticeFailure(context);
    return { outcome: 'sent', messages };
  }
}

/** Appends the messages not already kept for this day. A message is kept before it is removed from its queue. */
async function keepMessages(
  objectStorage: ObjectStorageGateway,
  day: string,
  scans: QueueScan[],
): Promise<void> {
  const recordName = failureRecordName(day);
  const existing = await objectStorage.readObject(FAILURE_RECORD_CONTAINER, recordName);
  const lines = newRecordLines(scans, recordedMessageIds(existing));
  if (lines.length === 0) {
    return;
  }
  const content = (existing ?? '') + lines.map((line) => `${line}\n`).join('');
  await objectStorage.writeObject(FAILURE_RECORD_CONTAINER, recordName, content);
}

/** Removes sent messages from their queues. A message that cannot be removed is read and reported again on the next run. */
async function removeFromQueues(
  context: ApplicationContext,
  queueGateway: ReturnType<typeof factory.getFailureQueueGateway>,
  scans: QueueScan[],
): Promise<void> {
  for (const { queue, messages } of scans) {
    for (const message of messages) {
      try {
        await queueGateway.deleteMessage(queue, message);
      } catch (error) {
        context.logger.error(
          MODULE_NAME,
          `Message ${message.messageId} in ${queue} could not be removed after its notice was sent (${(error as Error).message}). It will be reported again.`,
        );
      }
    }
  }
}

function describeListFailure(error: unknown): string {
  const status = (error as { statusCode?: unknown }).statusCode;
  if (typeof status === 'number') {
    return `HTTP ${status}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function describeSendFailure(result: Extract<FailureNoticeSendResult, { sent: false }>): string {
  if (result.reason === 'http-refused') {
    return `http-refused, HTTP ${result.status}`;
  }
  return [result.reason, result.reason === 'network-error' ? result.detail : undefined]
    .filter(Boolean)
    .join(', ');
}
