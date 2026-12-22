import {
  failureRecordDay,
  failureRecordName,
  newRecordLines,
  recordedMessageIds,
} from './failure-records';
import { FailureQueueMessage } from '../../gateways.types';

function at(
  messageId: string,
  insertedOn: string,
  body = '{"caseId":"case-1"}',
): FailureQueueMessage {
  return {
    messageId,
    popReceipt: `pop-${messageId}`,
    insertedOn: new Date(insertedOn),
    dequeueCount: 2,
    body,
  };
}

describe('failure records', () => {
  test('names the record for the UTC day of the run', () => {
    const day = failureRecordDay(new Date('2026-12-22T23:30:00-07:00'));

    expect(day).toBe('2026-12-23');
    expect(failureRecordName(day)).toBe('2026-12-23.jsonl');
  });

  test('reads no message ids from a day with no record', () => {
    expect(recordedMessageIds(null)).toEqual(new Set());
  });

  test('reads the message ids already kept in a record', () => {
    const content = [
      JSON.stringify({ queue: 'sync-cases-dlq', messageId: 'a' }),
      JSON.stringify({ queue: 'sync-cases-dlq', messageId: 'b' }),
      '',
    ].join('\n');

    expect(recordedMessageIds(content)).toEqual(new Set(['a', 'b']));
  });

  test('keeps each message with its queue, id, insertion time, dequeue count and body', () => {
    const lines = newRecordLines(
      [{ queue: 'sync-cases-dlq', messages: [at('a', '2026-12-10T09:00:00Z')] }],
      new Set(),
    );

    expect(lines.map((line) => JSON.parse(line))).toEqual([
      {
        queue: 'sync-cases-dlq',
        messageId: 'a',
        insertedOn: '2026-12-10T09:00:00.000Z',
        dequeueCount: 2,
        body: '{"caseId":"case-1"}',
      },
    ]);
  });

  test('leaves out messages already kept for the day', () => {
    const lines = newRecordLines(
      [
        {
          queue: 'sync-cases-dlq',
          messages: [at('a', '2026-12-10T09:00:00Z'), at('b', '2026-12-10T09:00:01Z')],
        },
      ],
      new Set(['a']),
    );

    expect(lines.map((line) => JSON.parse(line).messageId)).toEqual(['b']);
  });
});
