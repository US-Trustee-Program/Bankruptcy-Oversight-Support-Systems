import { QueueScan } from './failure-notice';

/** Blob container in the dataflows storage account. Each run writes one JSON Lines blob in it. */
export const FAILURE_RECORD_CONTAINER = 'dataflow-failures';

export function failureRecordName(now: Date): string {
  return `${now.toISOString().slice(0, 19).replace(/:/g, '-')}Z.jsonl`;
}

export function recordLines(scans: QueueScan[]): string[] {
  const lines: string[] = [];
  for (const { queue, messages } of scans) {
    for (const message of messages) {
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
