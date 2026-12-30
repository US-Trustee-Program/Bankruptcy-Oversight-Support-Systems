import { failureRecordName, recordLines } from './failure-records';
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
  test('names the record for the run time, with characters that are safe in blob names', () => {
    expect(failureRecordName(new Date('2026-12-23T15:04:05.678Z'))).toBe(
      '2026-12-23T15-04-05Z.jsonl',
    );
  });

  test('keeps each message with its queue, id, insertion time, dequeue count and body', () => {
    const lines = recordLines([
      { queue: 'sync-cases-dlq', complete: true, messages: [at('a', '2026-12-10T09:00:00Z')] },
    ]);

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

  test('keeps every message it is given, in queue order', () => {
    const lines = recordLines([
      { queue: 'sync-cases-dlq', complete: true, messages: [at('a', '2026-12-10T09:00:00Z')] },
      {
        queue: 'sync-cases-dlq-poison',
        complete: true,
        messages: [at('b', '2026-12-10T09:00:01Z')],
      },
    ]);

    expect(lines.map((line) => JSON.parse(line).messageId)).toEqual(['a', 'b']);
  });

  test('keeps a body containing a newline on one JSON Lines line, with the newline intact', () => {
    const body = 'first line\nsecond line';
    const lines = recordLines([
      {
        queue: 'sync-cases-dlq',
        complete: true,
        messages: [at('a', '2026-12-10T09:00:00Z', body)],
      },
    ]);

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).body).toBe(body);
  });

  test('keeps the messages already read from a queue whose scan was not complete', () => {
    const lines = recordLines([
      { queue: 'sync-cases-dlq', complete: false, messages: [at('a', '2026-12-10T09:00:00Z')] },
    ]);

    expect(lines.map((line) => JSON.parse(line).messageId)).toEqual(['a']);
  });
});
