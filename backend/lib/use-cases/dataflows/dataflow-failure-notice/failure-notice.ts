import { FailureQueueScan } from '../../gateways.types';

export type QueueScan = FailureQueueScan & { queue: string };

export type FailureGroup = {
  queue: string;
  count: number;
  earliest: Date;
  latest: Date;
};

function earliestOf(times: number[]): number {
  return times.reduce((min, time) => Math.min(min, time));
}

function latestOf(times: number[]): number {
  return times.reduce((max, time) => Math.max(max, time));
}

/** Groups the messages the scans read, by queue. */
export function groupFailures(scans: QueueScan[]): FailureGroup[] {
  const groups: FailureGroup[] = [];

  for (const { queue, messages } of scans) {
    if (messages.length === 0) {
      continue;
    }

    const times = messages.map((message) => message.insertedOn.getTime());
    groups.push({
      queue,
      count: messages.length,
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
): string {
  const lines = groups.map(
    (group) =>
      `${group.queue}: ${group.count} failed messages, earliest ${group.earliest.toISOString()}, latest ${group.latest.toISOString()}`,
  );

  const header = siteName
    ? `Failed dataflow work on ${siteName} (times UTC):`
    : 'Failed dataflow work (times UTC):';
  return [header, ...lines, `Saved to ${recordLocation}`].join('\n');
}
