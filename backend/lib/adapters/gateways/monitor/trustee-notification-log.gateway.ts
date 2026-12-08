import { LogsQueryResultStatus, LogsTable } from '@azure/monitor-query-logs';
import {
  TrusteeNotificationLogGateway,
  TrusteeNotificationLogRecord,
} from '../../../use-cases/gateways.types';
import {
  NOTIFICATION_LOG_LINE_MARKER,
  parseNotificationLogLine,
} from '../../../use-cases/notifications/trustee-change-notification-log';
import { ServerConfigError } from '../../../common-errors/server-config-error';
import {
  createGovLogsQueryClient,
  LogsQueryClientFactory,
  QueryLogger,
} from './acs-bounce-query.gateway';

const MODULE_NAME = 'TRUSTEE-NOTIFICATION-LOG-GATEWAY';

/** Trustee IDs are UUIDs; anything else is left out rather than written into the query. */
const SAFE_ID = /^[A-Za-z0-9-]+$/;

/**
 * The workspace is shared with the API and web app, so this is the oldest row of any app. It
 * still marks how far back dataflows records go: retention applies to the whole table and the
 * dataflows app logs continuously. Using the first notification line instead would treat a
 * stretch with no trustee changes as having no records.
 */
const EARLIEST_QUERY = `
AppTraces
| summarize earliest = min(TimeGenerated)
`;

const recordsQuery = (trusteeIds: string[]) => `
AppTraces
| where Message has 'trusteeId' and Message contains '${NOTIFICATION_LOG_LINE_MARKER}'
| extend trusteeId = extract(@"trusteeId '([^']+)'", 1, Message)
| where trusteeId in (${trusteeIds.map((id) => `'${id}'`).join(', ')})
| project TimeGenerated, Message
`;

// The SDK returns datetime columns as Date objects; a string is accepted too, as the bounce
// gateway does, so a change in how the SDK types the column does not break the report.
const toIso = (value: unknown) =>
  (value instanceof Date ? value : new Date(String(value))).toISOString();

/**
 * Reads trustee change notification log lines from the AppTraces table of the Log Analytics
 * workspace the dataflows app logs to.
 */
export class AppTracesTrusteeNotificationLogGateway implements TrusteeNotificationLogGateway {
  constructor(
    private readonly clientFactory: LogsQueryClientFactory = createGovLogsQueryClient,
    private readonly logger?: QueryLogger,
  ) {}

  private async query(
    workspaceId: string,
    query: string,
    since: string,
  ): Promise<LogsTable | undefined> {
    const result = await this.clientFactory().queryWorkspace(workspaceId, query, {
      startTime: new Date(since),
      endTime: new Date(),
    });
    if (result.status !== LogsQueryResultStatus.Success) {
      const message = `Log Analytics query did not succeed (status: '${result.status}').`;
      this.logger?.error(MODULE_NAME, message, { workspaceId, since });
      throw new ServerConfigError(MODULE_NAME, { message });
    }
    return result.tables[0];
  }

  async findEarliestRecordTime(workspaceId: string, since: string): Promise<string | undefined> {
    const table = await this.query(workspaceId, EARLIEST_QUERY, since);
    const earliest = table?.rows[0]?.[0];
    return earliest ? toIso(earliest) : undefined;
  }

  async findNotificationRecords(
    workspaceId: string,
    trusteeIds: string[],
    since: string,
  ): Promise<TrusteeNotificationLogRecord[]> {
    const ids = trusteeIds.filter((id) => SAFE_ID.test(id));
    if (ids.length === 0) return [];
    const table = await this.query(workspaceId, recordsQuery(ids), since);
    // A successful query normally returns PrimaryResult; handled as the bounce gateway does.
    if (!table) return [];

    const timeIdx = table.columnDescriptors.findIndex((c) => c.name === 'TimeGenerated');
    const messageIdx = table.columnDescriptors.findIndex((c) => c.name === 'Message');
    // The query extracts the trustee ID with its own pattern; keep only lines the parser agrees
    // are about the trustees asked for, in case the two ever disagree.
    const wanted = new Set(ids);
    const records = table.rows.flatMap((row) => {
      const parsed = parseNotificationLogLine(String(row[messageIdx]));
      if (!parsed || !wanted.has(parsed.trusteeId)) return [];
      return [{ ...parsed, loggedAt: toIso(row[timeIdx]) }];
    });
    this.logger?.info(
      MODULE_NAME,
      `Found ${records.length} notification record(s) for ${ids.length} trustee(s).`,
    );
    return records;
  }
}
