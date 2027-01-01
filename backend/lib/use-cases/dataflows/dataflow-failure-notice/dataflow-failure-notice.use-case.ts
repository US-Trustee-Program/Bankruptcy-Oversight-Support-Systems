import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import {
  FailureNoticeSendResult,
  FailureQueueGateway,
  FailureQueueScan,
} from '../../gateways.types';
import {
  clearDataflowFailureNoticeFailure,
  getSystemConfig,
  recordDataflowFailureNoticeFailure,
} from '../../admin/system-config';
import { isReportedFailureQueue } from './failure-queues';
import { formatFailureNotice, groupFailures, QueueScan } from './failure-notice';
import { failureRecordName, FAILURE_RECORD_CONTAINER, recordLines } from './failure-records';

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
  undeleted: number;
};

export class DataflowFailureNoticeUseCase {
  async run(context: ApplicationContext): Promise<DataflowFailureNoticeSummary> {
    const config = await getSystemConfig(context);
    if (!config.dataflowFailureNoticeEnabled) {
      return { outcome: 'disabled', messages: 0, undeleted: 0 };
    }

    const gateway = factory.getFailureNoticeGateway(
      context,
      config.dataflowFailureNoticeWebhookUrl,
    );
    const configStatus = gateway.configStatus();
    if (configStatus === 'not-configured') {
      return { outcome: 'not-configured', messages: 0, undeleted: 0 };
    }
    if (configStatus === 'invalid-url') {
      context.logger.error(MODULE_NAME, 'Slack webhook URL is invalid; no notice sent.');
      return { outcome: 'invalid-url', messages: 0, undeleted: 0 };
    }

    const queueGateway = factory.getFailureQueueGateway(context);
    let queueNames: string[];
    try {
      queueNames = (await queueGateway.listQueues()).filter(isReportedFailureQueue).sort();
    } catch (error) {
      context.logger.error(
        MODULE_NAME,
        `Failure queues could not be listed: ${describeError(error)}`,
      );
      await recordDataflowFailureNoticeFailure(context, 'list', describeStorageError(error));
      return { outcome: 'list-failed', messages: 0, undeleted: 0 };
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
          `Queue ${queue} could not be read: ${describeError(error)}`,
        );
        unreadable.push(queue);
        scan = { messages: [], complete: false };
      }
      if (!scan.complete && !unreadable.includes(queue)) {
        context.logger.warn(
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
        return { outcome: 'read-failed', messages: 0, undeleted: 0 };
      }
      await clearDataflowFailureNoticeFailure(context);
      return { outcome: 'empty', messages: 0, undeleted: 0 };
    }
    const messages = groups.reduce((total, group) => total + group.count, 0);

    const recordName = failureRecordName(new Date());
    const recordLocation = `${FAILURE_RECORD_CONTAINER}/${recordName}`;
    try {
      await factory.getObjectStorageGateway(context).writeObject(
        FAILURE_RECORD_CONTAINER,
        recordName,
        recordLines(scans)
          .map((line) => `${line}\n`)
          .join(''),
      );
    } catch (error) {
      context.logger.error(
        MODULE_NAME,
        `Failed messages could not be saved to ${recordLocation} (${describeError(error)}):${messages} messages across ${groups.length} queue(s). No notice was sent and the messages stay in their queues.`,
      );
      await recordDataflowFailureNoticeFailure(context, 'capture', describeStorageError(error));
      return { outcome: 'capture-failed', messages, undeleted: 0 };
    }

    const result = await gateway.send(
      formatFailureNotice(
        groups,
        recordLocation,
        context.config.get('siteName') as string | undefined,
        context.config.get('deployedEnvironmentName') as string | undefined,
      ),
    );
    if (result.sent === false) {
      const reason = describeSendFailure(result);
      context.logger.error(
        MODULE_NAME,
        `Failure notice was not sent to ${gateway.destination} (${reason}): ${messages} messages across ${groups.length} queue(s). The messages stay in their queues and the next run will try again.`,
      );
      await recordDataflowFailureNoticeFailure(context, 'send', reason);
      return { outcome: 'send-failed', messages, undeleted: 0 };
    }

    const undeleted = await removeFromQueues(context, queueGateway, scans);

    if (readFailure) {
      await recordDataflowFailureNoticeFailure(context, 'read', readFailure);
      return { outcome: 'read-failed', messages, undeleted };
    }
    await clearDataflowFailureNoticeFailure(context);
    return { outcome: 'sent', messages, undeleted };
  }
}

/** Removes sent messages from their queues and returns how many could not be removed. A message that cannot be removed is read and reported again on the next run. */
async function removeFromQueues(
  context: ApplicationContext,
  queueGateway: FailureQueueGateway,
  scans: QueueScan[],
): Promise<number> {
  let undeleted = 0;
  for (const { queue, messages } of scans) {
    for (const message of messages) {
      try {
        await queueGateway.deleteMessage(queue, message);
      } catch (error) {
        undeleted++;
        context.logger.error(
          MODULE_NAME,
          `Message ${message.messageId} in ${queue} could not be removed after its notice was sent (${describeError(error)}). It will be reported again.`,
        );
      }
    }
  }
  return undeleted;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeStorageError(error: unknown): string {
  const status = (error as { statusCode?: unknown }).statusCode;
  if (typeof status === 'number') {
    return `HTTP ${status}`;
  }
  return describeError(error);
}

function describeSendFailure(result: Extract<FailureNoticeSendResult, { sent: false }>): string {
  if (result.reason === 'http-refused') {
    return `http-refused, HTTP ${result.status}`;
  }
  return [result.reason, result.reason === 'network-error' ? result.detail : undefined]
    .filter(Boolean)
    .join(', ');
}
