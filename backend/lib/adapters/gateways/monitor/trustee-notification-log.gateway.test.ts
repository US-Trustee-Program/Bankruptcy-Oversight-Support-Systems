import { vi } from 'vitest';
import { LogsColumn, LogsQueryClient, LogsQueryResultStatus } from '@azure/monitor-query-logs';
import { LoggerImpl } from '../../services/logger.service';
import {
  notificationCompleteMessage,
  notificationNoRecipientsMessage,
} from '../../../use-cases/notifications/trustee-change-notification-log';
import { AppTracesTrusteeNotificationLogGateway } from './trustee-notification-log.gateway';

const WORKSPACE = 'workspace-guid';
const SINCE = '2026-10-01T00:00:00.000Z';
const TRUSTEE_ID = '6c1a9f2e-0b7d-4d3a-9e55-2f1c8b7a4d10';
const OTHER_TRUSTEE_ID = '0b9e3c2a-5f41-4e8d-a6b7-3d2c1e0f9a88';

function asLogged(message: string): string {
  let line = '';
  new LoggerImpl('invocation-1', (text: string) => {
    line = text;
  }).info('TRUSTEE-CHANGE-NOTIFICATION', message);
  return line;
}

function clientReturning(columns: LogsColumn[], rows: unknown[][]) {
  const queryWorkspace = vi.fn().mockResolvedValue({
    status: LogsQueryResultStatus.Success,
    tables: [{ name: 'PrimaryResult', columnDescriptors: columns, rows }],
  });
  return { client: { queryWorkspace } as unknown as LogsQueryClient, queryWorkspace };
}

const TRACE_COLUMNS: LogsColumn[] = [
  { name: 'TimeGenerated', type: 'datetime' },
  { name: 'Message', type: 'string' },
];

const logger = () => ({ info: vi.fn(), error: vi.fn() });

describe('AppTracesTrusteeNotificationLogGateway', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('findNotificationRecords', () => {
    test('returns a record for each notification line, as logged', async () => {
      const { client, queryWorkspace } = clientReturning(TRACE_COLUMNS, [
        [
          new Date('2026-11-25T15:01:00.000Z'),
          asLogged(notificationCompleteMessage(TRUSTEE_ID, 2, 0)),
        ],
        ['2026-11-26T09:00:00.000Z', asLogged(notificationNoRecipientsMessage(TRUSTEE_ID))],
      ]);
      const log = logger();
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client, log);

      const records = await gateway.findNotificationRecords(WORKSPACE, [TRUSTEE_ID], SINCE);

      expect(records).toEqual([
        { trusteeId: TRUSTEE_ID, loggedAt: '2026-11-25T15:01:00.000Z', attempted: 2, failed: 0 },
        { trusteeId: TRUSTEE_ID, loggedAt: '2026-11-26T09:00:00.000Z', attempted: 0, failed: 0 },
      ]);
      const [workspace, query, timespan] = queryWorkspace.mock.calls[0];
      expect(workspace).toEqual(WORKSPACE);
      expect(query).toContain('AppTraces');
      expect(query).toContain(`'${TRUSTEE_ID}'`);
      expect(timespan.startTime).toEqual(new Date(SINCE));
      expect(log.info).toHaveBeenCalledWith(
        expect.any(String),
        'Found 2 notification record(s) for 1 trustee(s).',
      );
    });

    test('skips lines that are not notification lines and records for other trustees', async () => {
      const { client } = clientReturning(TRACE_COLUMNS, [
        ['2026-11-25T15:01:00.000Z', asLogged('Unrelated line.')],
        ['2026-11-25T15:02:00.000Z', asLogged(notificationCompleteMessage('other', 1, 0))],
      ]);
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      expect(await gateway.findNotificationRecords(WORKSPACE, [TRUSTEE_ID], SINCE)).toEqual([]);
    });

    test('names every trustee asked for in one list', async () => {
      const { client, queryWorkspace } = clientReturning(TRACE_COLUMNS, []);
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      await gateway.findNotificationRecords(WORKSPACE, [TRUSTEE_ID, OTHER_TRUSTEE_ID], SINCE);

      expect(queryWorkspace.mock.calls[0][1]).toContain(
        `| where trusteeId in ('${TRUSTEE_ID}', '${OTHER_TRUSTEE_ID}')`,
      );
    });

    test.each(["x') or 1==1 //", "x') or 1==1 //a"])(
      'leaves IDs that are not plain identifiers out of the query: %s',
      async (unsafe) => {
        const { client, queryWorkspace } = clientReturning(TRACE_COLUMNS, []);
        const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

        await gateway.findNotificationRecords(WORKSPACE, [TRUSTEE_ID, unsafe], SINCE);

        const query = queryWorkspace.mock.calls[0][1];
        expect(query).toContain(`'${TRUSTEE_ID}'`);
        expect(query).not.toContain('or 1==1');
      },
    );

    test('does not query when no trustee ID is left', async () => {
      const { client, queryWorkspace } = clientReturning(TRACE_COLUMNS, []);
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      expect(await gateway.findNotificationRecords(WORKSPACE, ["x') or 1==1 //"], SINCE)).toEqual(
        [],
      );
      expect(queryWorkspace).not.toHaveBeenCalled();
    });

    test('returns nothing when the result has no table', async () => {
      const client = {
        queryWorkspace: vi
          .fn()
          .mockResolvedValue({ status: LogsQueryResultStatus.Success, tables: [] }),
      } as unknown as LogsQueryClient;
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      expect(await gateway.findNotificationRecords(WORKSPACE, [TRUSTEE_ID], SINCE)).toEqual([]);
    });

    test('throws when the query does not succeed', async () => {
      const client = {
        queryWorkspace: vi
          .fn()
          .mockResolvedValue({ status: LogsQueryResultStatus.PartialFailure, tables: [] }),
      } as unknown as LogsQueryClient;
      const log = logger();
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client, log);

      await expect(gateway.findNotificationRecords(WORKSPACE, [TRUSTEE_ID], SINCE)).rejects.toThrow(
        expect.objectContaining({ status: 500 }),
      );
      expect(log.error).toHaveBeenCalledWith(
        expect.any(String),
        "Log Analytics query did not succeed (status: 'PartialFailure').",
        { workspaceId: WORKSPACE, since: SINCE },
      );
    });
  });

  describe('findEarliestRecordTime', () => {
    const EARLIEST_COLUMNS: LogsColumn[] = [{ name: 'earliest', type: 'datetime' }];

    test('returns the earliest trace time as an ISO string', async () => {
      const { client, queryWorkspace } = clientReturning(EARLIEST_COLUMNS, [
        [new Date('2026-11-07T04:00:00.000Z')],
      ]);
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      expect(await gateway.findEarliestRecordTime(WORKSPACE, SINCE)).toEqual(
        '2026-11-07T04:00:00.000Z',
      );
      expect(queryWorkspace.mock.calls[0][1]).toContain('min(TimeGenerated)');
    });

    test('returns undefined when the workspace holds no trace', async () => {
      const { client } = clientReturning(EARLIEST_COLUMNS, [[null]]);
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      expect(await gateway.findEarliestRecordTime(WORKSPACE, SINCE)).toBeUndefined();
    });

    test('returns undefined when the result has no table', async () => {
      const client = {
        queryWorkspace: vi
          .fn()
          .mockResolvedValue({ status: LogsQueryResultStatus.Success, tables: [] }),
      } as unknown as LogsQueryClient;
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      expect(await gateway.findEarliestRecordTime(WORKSPACE, SINCE)).toBeUndefined();
    });

    test('throws when the query does not succeed', async () => {
      const client = {
        queryWorkspace: vi
          .fn()
          .mockResolvedValue({ status: LogsQueryResultStatus.PartialFailure, tables: [] }),
      } as unknown as LogsQueryClient;
      const gateway = new AppTracesTrusteeNotificationLogGateway(() => client);

      await expect(gateway.findEarliestRecordTime(WORKSPACE, SINCE)).rejects.toThrow(
        expect.objectContaining({ status: 500 }),
      );
    });
  });
});
