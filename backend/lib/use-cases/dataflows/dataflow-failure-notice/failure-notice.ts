import { DataflowFailureNoticeEnvironmentLabel } from '@common/cams/system-config';
import { FailureQueueScan } from '../../gateways.types';

export type QueueScan = FailureQueueScan & { queue: string };

export type FailureGroup = {
  queue: string;
  count: number;
  complete: boolean;
  messageIds: string[];
  earliest: Date;
  latest: Date;
};

const MAX_IDS_PER_QUEUE = 20;

function earliestOf(times: number[]): number {
  return times.reduce((min, time) => Math.min(min, time));
}

function latestOf(times: number[]): number {
  return times.reduce((max, time) => Math.max(max, time));
}

/** Groups the messages the scans read, by queue. */
export function groupFailures(scans: QueueScan[]): FailureGroup[] {
  const groups: FailureGroup[] = [];

  for (const { queue, messages, complete } of scans) {
    if (messages.length === 0) {
      continue;
    }

    const times = messages.map((message) => message.insertedOn.getTime());
    groups.push({
      queue,
      count: messages.length,
      complete,
      messageIds: messages.map((message) => message.messageId),
      earliest: new Date(earliestOf(times)),
      latest: new Date(latestOf(times)),
    });
  }

  return groups.sort((a, b) => a.queue.localeCompare(b.queue));
}

export function formatFailureNotice(
  groups: FailureGroup[],
  recordLocation: string,
  siteName?: string,
  environmentLabel?: DataflowFailureNoticeEnvironmentLabel,
): string {
  const lines = groups.map((group) => {
    const shown = group.messageIds.slice(0, MAX_IDS_PER_QUEUE).join(', ');
    const more =
      group.messageIds.length > MAX_IDS_PER_QUEUE
        ? `, and ${group.messageIds.length - MAX_IDS_PER_QUEUE} more`
        : '';
    return `${group.queue}: ${group.count}${group.complete ? '' : '+'} failed messages, earliest ${group.earliest.toISOString()}, latest ${group.latest.toISOString()}, message ids ${shown}${more}`;
  });

  const subject = environmentLabel
    ? `Failed dataflow work from ${environmentLabel}`
    : 'Failed dataflow work';
  const header = siteName ? `${subject} on ${siteName} (times UTC):` : `${subject} (times UTC):`;
  return [header, ...lines, `Saved to ${recordLocation}`].join('\n');
}
