import { FailureQueueMessage, FailureQueueScan } from '../../gateways.types';
import { FailureQueue, UNCONSUMED_FAILURE_QUEUES } from './failure-queues';

export type QueueScan = FailureQueueScan & { queue: string };

/** Per queue: ids of failed messages already reported and still queued. */
export type ReportedIds = Record<string, string[]>;

export type FailureGroup = FailureQueue & {
  count: number;
  earliest: Date;
  latest: Date;
};

const allowList = new Map(UNCONSUMED_FAILURE_QUEUES.map((entry) => [entry.queue, entry]));

function earliestOf(times: number[]): number {
  return times.reduce((min, time) => Math.min(min, time));
}

function latestOf(times: number[]): number {
  return times.reduce((max, time) => Math.max(max, time));
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

function unreported(messages: FailureQueueMessage[], reported: string[]): FailureQueueMessage[] {
  const known = new Set(reported);
  return messages.filter((message) => !known.has(message.messageId));
}

/**
 * Groups the scanned messages that have not been reported yet. Identity is the message id rather
 * than its insertion time, so messages that share a timestamp, or are read late, are still reported.
 */
export function groupFailures(scans: QueueScan[], reported: ReportedIds): FailureGroup[] {
  const groups: FailureGroup[] = [];

  for (const { queue, messages } of scans) {
    const failureQueue = allowList.get(queue);
    if (!failureQueue) {
      continue;
    }

    const newer = unreported(messages, reported[queue] ?? []).map((message) =>
      message.insertedOn.getTime(),
    );
    if (newer.length === 0) {
      continue;
    }

    groups.push({
      dataflow: failureQueue.dataflow,
      queue: failureQueue.queue,
      count: newer.length,
      earliest: new Date(earliestOf(newer)),
      latest: new Date(latestOf(newer)),
    });
  }

  return groups.sort(
    (a, b) => a.dataflow.localeCompare(b.dataflow) || a.queue.localeCompare(b.queue),
  );
}

/**
 * The reported ids to store after a notice is sent. A complete scan saw every queued message, so
 * ids of messages that were consumed are dropped. An incomplete scan keeps the earlier ids, because
 * unscanned messages may still be queued.
 */
export function nextReportedIds(scans: QueueScan[], reported: ReportedIds): ReportedIds {
  const next: ReportedIds = {};
  for (const { queue, messages, complete } of scans) {
    const scanned = messages.map((message) => message.messageId);
    next[queue] = unique(complete ? scanned : [...(reported[queue] ?? []), ...scanned]);
  }
  return next;
}

export function formatFailureNotice(groups: FailureGroup[], siteName?: string): string {
  const listed = groups.filter((group) => allowList.get(group.queue)?.dataflow === group.dataflow);
  if (listed.length === 0) {
    return '';
  }

  const lines = listed.map(
    (group) =>
      `${group.dataflow} / ${group.queue}: ${group.count} failed messages, earliest ${group.earliest.toISOString()}, latest ${group.latest.toISOString()}`,
  );

  const header = siteName
    ? `Failed dataflow work on ${siteName} (times UTC):`
    : 'Failed dataflow work (times UTC):';
  return [header, ...lines].join('\n');
}
