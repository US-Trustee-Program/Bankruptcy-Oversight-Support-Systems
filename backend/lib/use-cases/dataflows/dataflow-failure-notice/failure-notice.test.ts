import { formatFailureNotice, groupFailures, QueueScan } from './failure-notice';
import { FailureQueueMessage } from '../../gateways.types';

const SYNC_CASES_DLQ = 'sync-cases-dlq';
const BACKFILL_DLQ = 'backfill-case-appointment-dates-dlq-poison';
const RECORD = 'dataflow-failures/2026-12-22.jsonl';

function at(messageId: string, iso: string): FailureQueueMessage {
  return {
    messageId,
    popReceipt: `pop-${messageId}`,
    insertedOn: new Date(iso),
    dequeueCount: 1,
    body: '{}',
  };
}

function scan(queue: string, messages: FailureQueueMessage[], complete = true): QueueScan {
  return { queue, messages, complete };
}

describe('groupFailures', () => {
  test('groups every message by queue with count, earliest and latest', () => {
    const groups = groupFailures([
      scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z'), at('b', '2026-12-10T12:00:00Z')]),
    ]);

    expect(groups).toEqual([
      {
        queue: SYNC_CASES_DLQ,
        count: 2,
        earliest: new Date('2026-12-08T09:30:00Z'),
        latest: new Date('2026-12-10T12:00:00Z'),
      },
    ]);
  });

  test('omits queues with no messages', () => {
    expect(groupFailures([scan(SYNC_CASES_DLQ, [])])).toEqual([]);
  });

  test('returns groups sorted by queue name', () => {
    const groups = groupFailures([
      scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z')]),
      scan(BACKFILL_DLQ, [at('b', '2026-12-10T00:00:00Z')]),
    ]);

    expect(groups.map((group) => group.queue)).toEqual([BACKFILL_DLQ, SYNC_CASES_DLQ]);
  });
});

describe('formatFailureNotice', () => {
  test('formats each queue with its count, UTC times and where the record is kept', () => {
    const text = formatFailureNotice(
      groupFailures([
        scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z'), at('b', '2026-12-10T12:00:00Z')]),
      ]),
      RECORD,
    );

    expect(text).toBe(
      [
        'Failed dataflow work (times UTC):',
        'sync-cases-dlq: 2 failed messages, earliest 2026-12-08T09:30:00.000Z, latest 2026-12-10T12:00:00.000Z',
        `Saved to ${RECORD}`,
      ].join('\n'),
    );
  });

  test('names the site in the header when one is given', () => {
    const text = formatFailureNotice(
      groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z')])]),
      RECORD,
      'func-ustp-cams-dev-dataflows',
    );

    expect(text.split('\n')[0]).toBe(
      'Failed dataflow work on func-ustp-cams-dev-dataflows (times UTC):',
    );
  });

  test('never includes message ids or message bodies', () => {
    const text = formatFailureNotice(
      groupFailures([
        scan(SYNC_CASES_DLQ, [
          { ...at('message-id-secret-123', '2026-12-10T00:00:00Z'), body: '{"ssn":"123-45-6789"}' },
        ]),
      ]),
      RECORD,
    );

    expect(text).not.toContain('message-id-secret-123');
    expect(text).not.toContain('123-45-6789');
    expect(text).toContain(SYNC_CASES_DLQ);
  });
});
