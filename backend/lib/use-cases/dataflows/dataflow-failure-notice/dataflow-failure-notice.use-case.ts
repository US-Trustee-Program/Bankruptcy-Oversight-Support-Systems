import { ApplicationContext } from '../../../adapters/types/basic';
import factory from '../../../factory';
import { isNotFoundError } from '../../../common-errors/not-found-error';
import { FailureNoticeState, RuntimeStateRepository } from '../../gateways.types';
import { getSystemConfig } from '../../admin/system-config';
import { UNCONSUMED_FAILURE_QUEUES } from './failure-queues';
import { formatFailureNotice, groupFailures, QueueInsertions, Watermarks } from './failure-notice';

const MODULE_NAME = 'DATAFLOW-FAILURE-NOTICE';
const STATE_TYPE = 'DATAFLOW_FAILURE_NOTICE_STATE';

type DataflowFailureNoticeOutcome =
  | 'disabled'
  | 'not-configured'
  | 'unresolved-reference'
  | 'invalid-url'
  | 'initialized'
  | 'empty'
  | 'sent'
  | 'send-failed';

export type DataflowFailureNoticeSummary = {
  outcome: DataflowFailureNoticeOutcome;
  messages: number;
};

export class DataflowFailureNoticeUseCase {
  async run(
    context: ApplicationContext,
    now: Date = new Date(),
  ): Promise<DataflowFailureNoticeSummary> {
    const config = await getSystemConfig(context);
    if (!config.dataflowFailureNoticeEnabled) {
      return { outcome: 'disabled', messages: 0 };
    }

    const gateway = factory.getFailureNoticeGateway(context);
    const configStatus = gateway.configStatus();
    if (configStatus === 'not-configured') {
      context.logger.error(MODULE_NAME, 'Slack webhook URL is not configured; no notice sent.');
      return { outcome: 'not-configured', messages: 0 };
    }
    if (configStatus === 'unresolved-reference') {
      context.logger.error(MODULE_NAME, 'Key Vault reference unresolved; no notice sent.');
      return { outcome: 'unresolved-reference', messages: 0 };
    }
    if (configStatus === 'invalid-url') {
      context.logger.error(MODULE_NAME, 'Slack webhook URL is invalid; no notice sent.');
      return { outcome: 'invalid-url', messages: 0 };
    }

    const stateRepo = factory.getRuntimeStateRepository<FailureNoticeState>(context);
    const state = await readState(stateRepo);

    if (!state) {
      const watermarks = Object.fromEntries(
        UNCONSUMED_FAILURE_QUEUES.map(({ queue }) => [queue, now.toISOString()]),
      );
      await saveState(stateRepo, watermarks);
      return { outcome: 'initialized', messages: 0 };
    }

    const queueGateway = factory.getFailureQueueGateway(context);
    const insertions: QueueInsertions[] = [];
    for (const { queue } of UNCONSUMED_FAILURE_QUEUES) {
      insertions.push({ queue, insertedOn: await queueGateway.listInsertionTimes(queue) });
    }

    const groups = groupFailures(insertions, toDates(state.watermarks));
    if (groups.length === 0) {
      return { outcome: 'empty', messages: 0 };
    }
    const messages = groups.reduce((total, group) => total + group.count, 0);

    const result = await gateway.send(formatFailureNotice(groups));
    if (result.sent === false) {
      const reason =
        result.reason === 'http-refused'
          ? `http-refused, HTTP ${result.status}`
          : [result.reason, result.reason === 'network-error' ? result.detail : undefined]
              .filter(Boolean)
              .join(', ');
      const earliest = new Date(Math.min(...groups.map((group) => group.earliest.getTime())));
      context.logger.error(
        MODULE_NAME,
        `Failure notice was not sent to ${gateway.destination} (${reason}): ${messages} messages across ${groups.length} queue(s), earliest unreported ${earliest.toISOString()}. State is unchanged, so the next run reports these messages again.`,
      );
      return { outcome: 'send-failed', messages };
    }

    await saveState(stateRepo, advanceWatermarks(state.watermarks, insertions));
    return { outcome: 'sent', messages };
  }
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

async function saveState(
  stateRepo: RuntimeStateRepository<FailureNoticeState>,
  watermarks: Record<string, string>,
): Promise<void> {
  await stateRepo.upsert({ documentType: STATE_TYPE, watermarks });
}

function toDates(watermarks: Record<string, string>): Watermarks {
  return Object.fromEntries(
    Object.entries(watermarks).flatMap(([queue, iso]) => {
      const time = new Date(iso);
      return Number.isNaN(time.getTime()) ? [] : [[queue, time]];
    }),
  );
}

function advanceWatermarks(
  previous: Record<string, string>,
  insertions: QueueInsertions[],
): Record<string, string> {
  const next = { ...previous };
  const current = toDates(previous);
  for (const { queue, insertedOn } of insertions) {
    for (const time of insertedOn) {
      if (!current[queue] || time > current[queue]) {
        current[queue] = time;
        next[queue] = time.toISOString();
      }
    }
  }
  return next;
}
