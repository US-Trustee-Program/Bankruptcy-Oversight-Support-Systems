import { FailureQueue, UNCONSUMED_FAILURE_QUEUES } from './failure-queues';

export type QueueInsertions = {
  queue: string;
  insertedOn: Date[];
};

export type FailureGroup = FailureQueue & {
  count: number;
  earliest: Date;
  latest: Date;
};

export type Watermarks = Record<string, Date>;

const MAX_LINES = 20;

const allowList = new Map(UNCONSUMED_FAILURE_QUEUES.map((entry) => [entry.queue, entry]));

function earliestOf(times: number[]): number {
  return times.reduce((min, time) => Math.min(min, time));
}

function latestOf(times: number[]): number {
  return times.reduce((max, time) => Math.max(max, time));
}

export function groupFailures(queues: QueueInsertions[], watermarks: Watermarks): FailureGroup[] {
  const groups: FailureGroup[] = [];

  for (const { queue, insertedOn } of queues) {
    const failureQueue = allowList.get(queue);
    if (!failureQueue) {
      continue;
    }

    const watermark = watermarks[queue];
    const newer = insertedOn
      .filter((time) => !watermark || time > watermark)
      .map((time) => time.getTime());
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

export function formatFailureNotice(groups: FailureGroup[]): string {
  const listed = groups.filter((group) => allowList.get(group.queue)?.dataflow === group.dataflow);
  if (listed.length === 0) {
    return '';
  }

  const lines = listed
    .slice(0, MAX_LINES)
    .map(
      (group) =>
        `${group.dataflow} / ${group.queue}: ${group.count} failed messages, earliest ${group.earliest.toISOString()}, latest ${group.latest.toISOString()}`,
    );

  const hidden = listed.length - lines.length;
  if (hidden > 0) {
    lines.push(`...and ${hidden} more`);
  }

  return ['Failed production dataflow work (times UTC):', ...lines].join('\n');
}
