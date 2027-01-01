import { formatFailureNotice, groupFailures, QueueScan } from './failure-notice';
import { FailureQueueMessage } from '../../gateways.types';

const SYNC_CASES_DLQ = 'sync-cases-dlq';
const BACKFILL_DLQ = 'backfill-case-appointment-dates-dlq-poison';
const RECORD = 'dataflow-failures/2026-12-22T10-00-00Z.jsonl';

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
        complete: true,
        messageIds: ['a', 'b'],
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
        'sync-cases-dlq: 2 failed messages, earliest 2026-12-08T09:30:00.000Z, latest 2026-12-10T12:00:00.000Z, message ids a, b',
        `Saved to ${RECORD}`,
      ].join('\n'),
    );
  });

  test('marks a queue whose scan stopped at the cap as a lower bound', () => {
    const text = formatFailureNotice(
      groupFailures([
        scan(
          SYNC_CASES_DLQ,
          [at('a', '2026-12-08T09:30:00Z'), at('b', '2026-12-10T12:00:00Z')],
          false,
        ),
      ]),
      RECORD,
    );

    expect(text).toContain('sync-cases-dlq: 2+ failed messages,');
  });

  test('says message in the singular for exactly one complete message', () => {
    const text = formatFailureNotice(
      groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z')], true)]),
      RECORD,
    );

    expect(text).toContain('sync-cases-dlq: 1 failed message,');
  });

  test('keeps messages in the plural for one message from a scan that stopped early', () => {
    const text = formatFailureNotice(
      groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z')], false)]),
      RECORD,
    );

    expect(text).toContain('sync-cases-dlq: 1+ failed messages,');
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

  test('names the environment in the header when one is given', () => {
    const text = formatFailureNotice(
      groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z')])]),
      RECORD,
      'func-ustp-cams-dev-dataflows',
      'development',
    );

    expect(text.split('\n')[0]).toBe(
      'Failed dataflow work from development on func-ustp-cams-dev-dataflows (times UTC):',
    );
  });

  test('names only the environment when there is no site name', () => {
    const text = formatFailureNotice(
      groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z')])]),
      RECORD,
      undefined,
      'production',
    );

    expect(text.split('\n')[0]).toBe('Failed dataflow work from production (times UTC):');
  });

  test('lists up to 20 message ids for a queue and says how many more there are', () => {
    const messages = Array.from({ length: 21 }, (_, index) =>
      at(`m${index}`, '2026-12-10T00:00:00Z'),
    );
    const ids = Array.from({ length: 20 }, (_, index) => `m${index}`).join(', ');

    const text = formatFailureNotice(groupFailures([scan(SYNC_CASES_DLQ, messages)]), RECORD);

    expect(text).toContain(`message ids ${ids}, and 1 more`);
    expect(text).not.toContain('m20,');
  });

  test('lists exactly 20 message ids without saying any are more', () => {
    const messages = Array.from({ length: 20 }, (_, index) =>
      at(`m${index}`, '2026-12-10T00:00:00Z'),
    );

    const text = formatFailureNotice(groupFailures([scan(SYNC_CASES_DLQ, messages)]), RECORD);

    expect(text).toContain('message ids m0, m1, m2');
    expect(text).toContain('m19');
    expect(text).not.toContain('more');
  });

  test('never includes message bodies', () => {
    const text = formatFailureNotice(
      groupFailures([
        scan(SYNC_CASES_DLQ, [
          { ...at('message-id-1', '2026-12-10T00:00:00Z'), body: '{"ssn":"123-45-6789"}' },
        ]),
      ]),
      RECORD,
    );

    expect(text).not.toContain('123-45-6789');
    expect(text).toContain('message-id-1');
  });
});
