import { formatFailureNotice, groupFailures, QueueScan } from './failure-notice';

const SYNC_CASES_DLQ = 'sync-cases-dlq';
const BACKFILL_DLQ = 'backfill-case-appointment-dates-dlq-poison';

function at(messageId: string, iso: string) {
  return { messageId, insertedOn: new Date(iso) };
}

function scan(queue: string, messages: ReturnType<typeof at>[], complete = true): QueueScan {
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

  test('lists a message in every notice until it is cleared', () => {
    const first = groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z')])]);
    const second = groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z')])]);

    expect(second).toEqual(first);
    expect(second[0]).toMatchObject({ count: 1 });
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
  test('returns an empty string when there are no groups', () => {
    expect(formatFailureNotice([])).toBe('');
  });

  test('formats each queue with its count and UTC times', () => {
    const text = formatFailureNotice(
      groupFailures([
        scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z'), at('b', '2026-12-10T12:00:00Z')]),
      ]),
    );

    expect(text).toBe(
      [
        'Failed dataflow work (times UTC):',
        'sync-cases-dlq: 2 failed messages, earliest 2026-12-08T09:30:00.000Z, latest 2026-12-10T12:00:00.000Z',
      ].join('\n'),
    );
  });

  test('names the site in the header when one is given', () => {
    const text = formatFailureNotice(
      groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z')])]),
      'func-ustp-cams-dev-dataflows',
    );

    expect(text.split('\n')[0]).toBe(
      'Failed dataflow work on func-ustp-cams-dev-dataflows (times UTC):',
    );
  });

  test('never includes message ids', () => {
    const text = formatFailureNotice(
      groupFailures([scan(SYNC_CASES_DLQ, [at('message-id-secret-123', '2026-12-10T00:00:00Z')])]),
    );

    expect(text).not.toContain('message-id-secret-123');
    expect(text).toContain(SYNC_CASES_DLQ);
  });
});
