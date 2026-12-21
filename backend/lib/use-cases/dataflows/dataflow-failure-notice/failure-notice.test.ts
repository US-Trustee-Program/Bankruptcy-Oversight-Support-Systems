import { formatFailureNotice, groupFailures, nextReportedIds, QueueScan } from './failure-notice';

const SYNC_CASES_DLQ = 'sync-cases-dlq';
const BACKFILL_DLQ = 'backfill-case-appointment-dates-dlq-poison';

function at(messageId: string, iso: string) {
  return { messageId, insertedOn: new Date(iso) };
}

function scan(queue: string, messages: ReturnType<typeof at>[], complete = true): QueueScan {
  return { queue, messages, complete };
}

describe('groupFailures', () => {
  test('groups new messages by allow-listed dataflow and queue with count, earliest and latest', () => {
    const groups = groupFailures(
      [scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T09:30:00Z'), at('b', '2026-12-10T12:00:00Z')])],
      {},
    );

    expect(groups).toEqual([
      {
        dataflow: 'SYNC-CASES',
        queue: SYNC_CASES_DLQ,
        count: 2,
        earliest: new Date('2026-12-08T09:30:00Z'),
        latest: new Date('2026-12-10T12:00:00Z'),
      },
    ]);
  });

  test('skips messages whose ids are already reported', () => {
    const groups = groupFailures(
      [scan(SYNC_CASES_DLQ, [at('a', '2026-12-08T00:00:00Z'), at('b', '2026-12-09T00:00:00Z')])],
      { [SYNC_CASES_DLQ]: ['a'] },
    );

    expect(groups[0]).toMatchObject({ count: 1, earliest: new Date('2026-12-09T00:00:00Z') });
  });

  test('reports a message that shares a timestamp with a reported message', () => {
    const groups = groupFailures(
      [scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z'), at('b', '2026-12-10T00:00:00Z')])],
      { [SYNC_CASES_DLQ]: ['a'] },
    );

    expect(groups[0]).toMatchObject({ count: 1 });
  });

  test('omits queues with no new messages', () => {
    const groups = groupFailures([scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z')])], {
      [SYNC_CASES_DLQ]: ['a'],
    });

    expect(groups).toEqual([]);
  });

  test('drops queues that are not on the unconsumed allow-list', () => {
    const groups = groupFailures(
      [scan('not-on-the-allow-list', [at('a', '2026-12-10T00:00:00Z')])],
      {},
    );

    expect(groups).toEqual([]);
  });

  test('returns groups sorted by dataflow then queue', () => {
    const groups = groupFailures(
      [
        scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z')]),
        scan(BACKFILL_DLQ, [at('b', '2026-12-10T00:00:00Z')]),
      ],
      {},
    );

    expect(groups.map((group) => group.queue)).toEqual([BACKFILL_DLQ, SYNC_CASES_DLQ]);
  });
});

describe('nextReportedIds', () => {
  test('a complete scan keeps only the ids still queued', () => {
    const next = nextReportedIds(
      [scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z'), at('b', '2026-12-10T00:00:00Z')])],
      { [SYNC_CASES_DLQ]: ['a', 'consumed'] },
    );

    expect(next).toEqual({ [SYNC_CASES_DLQ]: ['a', 'b'] });
  });

  test('an incomplete scan keeps the earlier ids and adds the scanned ones', () => {
    const next = nextReportedIds([scan(SYNC_CASES_DLQ, [at('a', '2026-12-10T00:00:00Z')], false)], {
      [SYNC_CASES_DLQ]: ['unscanned'],
    });

    expect(next).toEqual({ [SYNC_CASES_DLQ]: ['unscanned', 'a'] });
  });
});

describe('formatFailureNotice', () => {
  test('returns an empty string when there are no groups', () => {
    expect(formatFailureNotice([])).toBe('');
  });

  test('formats each group with its count and UTC times', () => {
    const text = formatFailureNotice([
      {
        dataflow: 'SYNC-CASES',
        queue: SYNC_CASES_DLQ,
        count: 3,
        earliest: new Date('2026-12-08T09:30:00Z'),
        latest: new Date('2026-12-10T12:00:00Z'),
      },
    ]);

    expect(text).toBe(
      [
        'Failed dataflow work (times UTC):',
        'SYNC-CASES / sync-cases-dlq: 3 failed messages, earliest 2026-12-08T09:30:00.000Z, latest 2026-12-10T12:00:00.000Z',
      ].join('\n'),
    );
  });

  test('names the site in the header when one is given', () => {
    const text = formatFailureNotice(
      [
        {
          dataflow: 'SYNC-CASES',
          queue: SYNC_CASES_DLQ,
          count: 1,
          earliest: new Date('2026-12-08T09:30:00Z'),
          latest: new Date('2026-12-08T09:30:00Z'),
        },
      ],
      'func-ustp-cams-dev-dataflows',
    );

    expect(text.split('\n')[0]).toBe(
      'Failed dataflow work on func-ustp-cams-dev-dataflows (times UTC):',
    );
  });

  test('lists every allow-listed group, so no failing queue is hidden from the notice', () => {
    const groups = Array.from({ length: 25 }, (_, index) => ({
      dataflow: 'SYNC-CASES',
      queue: SYNC_CASES_DLQ,
      count: index + 1,
      earliest: new Date('2026-12-08T00:00:00Z'),
      latest: new Date('2026-12-08T00:00:00Z'),
    }));

    const lines = formatFailureNotice(groups).split('\n');

    expect(lines).toHaveLength(26);
    expect(lines[1]).toContain(': 1 failed');
    expect(lines[25]).toContain(': 25 failed');
    expect(lines.some((line) => line.startsWith('...and'))).toBe(false);
  });

  test('omits groups whose queue or dataflow is not on the allow-list', () => {
    const earliest = new Date('2026-12-10T00:00:00Z');
    const text = formatFailureNotice([
      {
        dataflow: 'SYNC-CASES',
        queue: 'case-0001-secret-resource-account',
        count: 1,
        earliest,
        latest: earliest,
      },
      {
        dataflow: 'CASE-CLOSED-EVENT',
        queue: SYNC_CASES_DLQ,
        count: 1,
        earliest,
        latest: earliest,
      },
    ]);

    expect(text).toBe('');
  });

  // Open for team discussion: this passes its input through groupFailures, not formatFailureNotice, and duplicates the allow-list drop test.
  test('never reveals text that was not in the allow-list, such as an SSN, case id or resource name', () => {
    const groups = groupFailures(
      [
        scan('123-45-6789', [at('a', '2026-12-10T00:00:00Z')]),
        scan('case-0001-secret-resource-account', [at('b', '2026-12-10T00:00:00Z')]),
        scan(SYNC_CASES_DLQ, [at('c', '2026-12-10T00:00:00Z')]),
      ],
      {},
    );

    const text = formatFailureNotice(groups);

    expect(text).not.toContain('123-45-6789');
    expect(text).not.toContain('case-0001');
    expect(text).not.toContain('secret-resource-account');
    expect(text).toContain('SYNC-CASES / sync-cases-dlq');
  });
});
