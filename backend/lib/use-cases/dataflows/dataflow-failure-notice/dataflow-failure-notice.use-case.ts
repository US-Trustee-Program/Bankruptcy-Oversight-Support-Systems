import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import { isNotFoundError } from '../../../common-errors/not-found-error';
import {
  FailureNoticeSendResult,
  FailureNoticeState,
  FailureQueueScan,
  RuntimeStateRepository,
} from '../../gateways.types';
import {
  clearDataflowFailureNoticeFailure,
  getSystemConfig,
  recordDataflowFailureNoticeFailure,
} from '../../admin/system-config';
import { UNCONSUMED_FAILURE_QUEUES } from './failure-queues';
import {
  formatFailureNotice,
  groupFailures,
  nextReportedIds,
  QueueScan,
  ReportedIds,
} from './failure-notice';

const MODULE_NAME = 'DATAFLOW-FAILURE-NOTICE';
const STATE_TYPE = 'DATAFLOW_FAILURE_NOTICE_STATE';
export const MAX_MESSAGES_PER_QUEUE = 2000;
const STATE_SAVE_ATTEMPTS = 3;

type DataflowFailureNoticeOutcome =
  'disabled' | 'not-configured' | 'invalid-url' | 'empty' | 'sent' | 'send-failed';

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
      context.logger.error(MODULE_NAME, 'Slack webhook URL is not configured; no notice sent.');
      return { outcome: 'not-configured', messages: 0 };
    }
    if (configStatus === 'invalid-url') {
      context.logger.error(MODULE_NAME, 'Slack webhook URL is invalid; no notice sent.');
      return { outcome: 'invalid-url', messages: 0 };
    }

    const stateRepo = factory.getRuntimeStateRepository<FailureNoticeState>(context);
    const reported: ReportedIds = (await readState(stateRepo))?.reported ?? {};

    const queueGateway = factory.getFailureQueueGateway(context);
    const scans: QueueScan[] = [];
    for (const { queue } of UNCONSUMED_FAILURE_QUEUES) {
      let scan: FailureQueueScan;
      try {
        scan = await queueGateway.scanQueue(queue, MAX_MESSAGES_PER_QUEUE);
      } catch (error) {
        // An unreadable queue must not stop the notice for the others. An incomplete empty scan
        // keeps this queue's stored ids unchanged, so its messages are reported once it can be read.
        context.logger.error(
          MODULE_NAME,
          `Queue ${queue} could not be read: ${(error as Error).message}`,
        );
        scan = { messages: [], complete: false };
      }
      if (!scan.complete) {
        context.logger.info(
          MODULE_NAME,
          `Queue ${queue} has more than ${MAX_MESSAGES_PER_QUEUE} messages; the rest are reported on later runs.`,
        );
      }
      scans.push({ queue, ...scan });
    }

    const groups = groupFailures(scans, reported);
    const next = nextReportedIds(scans, reported);
    if (groups.length === 0) {
      await saveState(context, stateRepo, next);
      await clearDataflowFailureNoticeFailure(context);
      return { outcome: 'empty', messages: 0 };
    }
    const messages = groups.reduce((total, group) => total + group.count, 0);

    const result = await gateway.send(
      formatFailureNotice(groups, context.config.get('siteName') as string | undefined),
    );
    if (result.sent === false) {
      const reason = describeSendFailure(result);
      const earliest = new Date(Math.min(...groups.map((group) => group.earliest.getTime())));
      context.logger.error(
        MODULE_NAME,
        `Failure notice was not sent to ${gateway.destination} (${reason}): ${messages} messages across ${groups.length} queue(s), earliest unreported ${earliest.toISOString()}. State is unchanged, so the next run reports these messages again.`,
      );
      await recordDataflowFailureNoticeFailure(context, reason);
      return { outcome: 'send-failed', messages };
    }

    await saveState(context, stateRepo, next);
    await clearDataflowFailureNoticeFailure(context);
    return { outcome: 'sent', messages };
  }
}

function describeSendFailure(result: Extract<FailureNoticeSendResult, { sent: false }>): string {
  if (result.reason === 'http-refused') {
    return `http-refused, HTTP ${result.status}`;
  }
  return [result.reason, result.reason === 'network-error' ? result.detail : undefined]
    .filter(Boolean)
    .join(', ');
}

async function readState(
  stateRepo: RuntimeStateRepository<FailureNoticeState>,
): Promise<FailureNoticeState | undefined> {
  try {
    return await stateRepo.read(STATE_TYPE);
  } catch (error) {
    if (isNotFoundError(error)) return undefined;
    throw error;
  }
}

/**
 * Saves the reported ids, retrying a few times. If every attempt fails after a notice was sent, the
 * next run may report the same messages again. The failure is logged and thrown so the trace shows it.
 */
async function saveState(
  context: ApplicationContext,
  stateRepo: RuntimeStateRepository<FailureNoticeState>,
  reported: ReportedIds,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await stateRepo.upsert({ documentType: STATE_TYPE, reported });
      return;
    } catch (error) {
      if (attempt >= STATE_SAVE_ATTEMPTS) {
        context.logger.error(
          MODULE_NAME,
          `Failure notice state could not be saved after ${STATE_SAVE_ATTEMPTS} attempts. The next run may report the same messages again.`,
        );
        throw error;
      }
    }
  }
}
