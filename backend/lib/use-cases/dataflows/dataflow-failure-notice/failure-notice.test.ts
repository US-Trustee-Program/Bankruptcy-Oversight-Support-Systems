import { formatFailureNotice, groupFailures } from './failure-notice';

const SYNC_CASES_DLQ = 'sync-cases-dlq';
const CASE_CLOSED_DLQ = 'case-closed-event-dlq';

describe('groupFailures', () => {
  test('groups insertion times by allow-listed dataflow and queue with count, earliest and latest', () => {
    const groups = groupFailures(
      [
        {
          queue: SYNC_CASES_DLQ,
          insertedOn: [new Date('2026-12-10T12:00:00Z'), new Date('2026-12-08T09:30:00Z')],
        },
      ],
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

  test('keeps only messages strictly newer than the queue watermark', () => {
    const watermark = new Date('2026-12-09T00:00:00Z');
    const groups = groupFailures(
      [
        {
          queue: SYNC_CASES_DLQ,
          insertedOn: [
            new Date('2026-12-08T00:00:00Z'),
            new Date('2026-12-09T00:00:00Z'),
            new Date('2026-12-10T00:00:00Z'),
          ],
        },
      ],
      { [SYNC_CASES_DLQ]: watermark },
    );

    expect(groups).toEqual([
      {
        dataflow: 'SYNC-CASES',
        queue: SYNC_CASES_DLQ,
        count: 1,
        earliest: new Date('2026-12-10T00:00:00Z'),
        latest: new Date('2026-12-10T00:00:00Z'),
      },
    ]);
  });

  test('applies each queue watermark independently', () => {
    const groups = groupFailures(
      [
        { queue: SYNC_CASES_DLQ, insertedOn: [new Date('2026-12-10T00:00:00Z')] },
        { queue: CASE_CLOSED_DLQ, insertedOn: [new Date('2026-12-10T00:00:00Z')] },
      ],
      { [SYNC_CASES_DLQ]: new Date('2026-12-11T00:00:00Z') },
    );

    expect(groups.map((group) => group.queue)).toEqual([CASE_CLOSED_DLQ]);
  });

  // Open for team discussion: no test covers a watermark that filters out every message, which is the common path after the first run.
  test('omits queues with no new messages', () => {
    const groups = groupFailures([{ queue: SYNC_CASES_DLQ, insertedOn: [] }], {});

    expect(groups).toEqual([]);
  });

  test('drops queues that are not on the unconsumed allow-list', () => {
    const groups = groupFailures(
      [{ queue: 'migrate-trustees-dlq', insertedOn: [new Date('2026-12-10T00:00:00Z')] }],
      {},
    );

    expect(groups).toEqual([]);
  });

  test('orders queues within the same dataflow by queue name', () => {
    const groups = groupFailures(
      [
        { queue: 'sync-cases-start-poison', insertedOn: [new Date('2026-12-10T00:00:00Z')] },
        { queue: SYNC_CASES_DLQ, insertedOn: [new Date('2026-12-10T00:00:00Z')] },
      ],
      {},
    );

    expect(groups.map((group) => group.queue)).toEqual([
      'sync-cases-dlq',
      'sync-cases-start-poison',
    ]);
  });

  test('returns groups sorted by dataflow then queue', () => {
    const groups = groupFailures(
      [
        { queue: SYNC_CASES_DLQ, insertedOn: [new Date('2026-12-10T00:00:00Z')] },
        { queue: CASE_CLOSED_DLQ, insertedOn: [new Date('2026-12-10T00:00:00Z')] },
      ],
      {},
    );

    expect(groups.map((group) => group.dataflow)).toEqual(['CASE-CLOSED-EVENT', 'SYNC-CASES']);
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
        'Failed production dataflow work (times UTC):',
        'SYNC-CASES / sync-cases-dlq: 3 failed messages, earliest 2026-12-08T09:30:00.000Z, latest 2026-12-10T12:00:00.000Z',
      ].join('\n'),
    );
  });

  // Open for team discussion: the cap is checked at 25 groups only, not at the boundary of 20 and 21.
  test('caps the number of group lines and reports how many were left out', () => {
    const groups = Array.from({ length: 25 }, (_, index) => ({
      dataflow: 'SYNC-CASES',
      queue: SYNC_CASES_DLQ,
      count: index + 1,
      earliest: new Date('2026-12-08T00:00:00Z'),
      latest: new Date('2026-12-08T00:00:00Z'),
    }));

    const lines = formatFailureNotice(groups).split('\n');

    expect(lines).toHaveLength(22);
    expect(lines[1]).toContain(': 1 failed');
    expect(lines[20]).toContain(': 20 failed');
    expect(lines[21]).toBe('...and 5 more');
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
        { queue: '123-45-6789', insertedOn: [new Date('2026-12-10T00:00:00Z')] },
        {
          queue: 'case-0001-secret-resource-account',
          insertedOn: [new Date('2026-12-10T00:00:00Z')],
        },
        { queue: SYNC_CASES_DLQ, insertedOn: [new Date('2026-12-10T00:00:00Z')] },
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
