import { FailureQueueMessage } from '../../gateways.types';

/** Blob container in the dataflows storage account. Each UTC day has one JSON Lines blob in it. */
export const FAILURE_RECORD_CONTAINER = 'dataflow-failures';

export type FailureRecordScan = { queue: string; messages: FailureQueueMessage[] };

export function failureRecordDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function failureRecordName(day: string): string {
  return `${day}.jsonl`;
}

export function recordedMessageIds(content: string | null): Set<string> {
  const ids = new Set<string>();
  for (const line of (content ?? '').split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    ids.add((JSON.parse(line) as { messageId: string }).messageId);
  }
  return ids;
}

/** Lines for the messages not already in the day's record, so a message is kept once per day. */
export function newRecordLines(scans: FailureRecordScan[], recorded: Set<string>): string[] {
  const lines: string[] = [];
  for (const { queue, messages } of scans) {
    for (const message of messages) {
      if (recorded.has(message.messageId)) {
        continue;
      }
      lines.push(
        JSON.stringify({
          queue,
          messageId: message.messageId,
          insertedOn: message.insertedOn.toISOString(),
          dequeueCount: message.dequeueCount,
          body: message.body,
        }),
      );
    }
  }
  return lines;
}
