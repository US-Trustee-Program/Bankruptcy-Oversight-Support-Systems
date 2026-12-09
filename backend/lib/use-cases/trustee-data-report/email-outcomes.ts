import {
  TrusteeDataDifference,
  TrusteeDataEmailOutcome,
  TrusteeDataEmailRecords,
} from '@common/cams/trustee-data-report';
import { TrusteeNotificationLogRecord } from '../gateways.types';

/**
 * When CAMS began sending trustee change notification emails: the date CAMS-768 was closed
 * (decided by Jon Harcey, 2026-12-07). A change before it is 'before-emails'.
 */
export const NOTIFICATION_EMAILS_BEGAN = '2026-07-08T00:00:00.000Z';

/**
 * When the notification began logging the trustee each email was about (commit f6fbd117c).
 * Before it a sent email left no record naming the trustee.
 */
export const PER_TRUSTEE_LOGGING_BEGAN = '2026-09-07T00:00:00.000Z';

/**
 * How long after a change its notification log line can appear. The notification is queued and
 * retried up to 5 times with a 1-minute visibility timeout (dataflows host.json), with margin.
 */
export const EMAIL_MATCH_WINDOW_MINUTES = 15;
const EMAIL_MATCH_WINDOW_MS = EMAIL_MATCH_WINDOW_MINUTES * 60_000;

/**
 * How far back email records go, given the earliest log record the workspace holds: the later of
 * that record and when per-trustee logging began. No record at all means records are not available.
 */
export function emailRecordsFrom(earliestRecord: string | undefined): TrusteeDataEmailRecords {
  if (!earliestRecord) return { available: false };
  const earliest = new Date(earliestRecord).toISOString();
  return {
    available: true,
    from: earliest > PER_TRUSTEE_LOGGING_BEGAN ? earliest : PER_TRUSTEE_LOGGING_BEGAN,
  };
}

type Rule =
  | { outcome: TrusteeDataEmailOutcome }
  | { needsRecords: true; trusteeId: string; changedOn: string }
  | { outcome: undefined };

const NONE: Rule = { outcome: undefined };

/** Applies every rule that does not need the log records. */
function ruleFor(row: TrusteeDataDifference, emailRecords?: TrusteeDataEmailRecords): Rule {
  const { cause } = row;
  if (!cause || cause.type === 'since-load') return NONE;
  // CAMS sends no notification when a trustee is created. A cams-only row's only other cause is
  // since-load, handled above; the check on the cause keeps that true if causes change.
  if (row.kind === 'cams-only' && cause.type === 'created-in-cams') {
    return { outcome: 'no-email-for-new-trustees' };
  }
  // Nor when a trustee's internal contact is edited (decided by Jon Harcey, 2026-12-07).
  if (row.kind === 'field' && row.field === 'internalAddress') {
    return { outcome: 'no-email-for-internal-contact-changes' };
  }
  const changedOn = new Date(cause.updatedOn).toISOString();
  if (changedOn < NOTIFICATION_EMAILS_BEGAN) return { outcome: 'before-emails' };
  if (!emailRecords?.available) return NONE;
  if (changedOn < emailRecords.from) return { outcome: 'older-than-records' };
  // Every row with a cause is about a CAMS trustee; only rows only TOD has lack the ID.
  return { needsRecords: true, trusteeId: row.camsTrusteeId!, changedOn };
}

/** The trustee and change time of each row whose outcome depends on the log records. */
export function emailRecordLookups(
  differences: TrusteeDataDifference[],
  emailRecords: TrusteeDataEmailRecords,
): { trusteeId: string; changedOn: string }[] {
  return differences.flatMap((row) => {
    const rule = ruleFor(row, emailRecords);
    return 'needsRecords' in rule ? [{ trusteeId: rule.trusteeId, changedOn: rule.changedOn }] : [];
  });
}

/** The record for the trustee closest after the change, within the match window. */
function matchingRecord(
  records: TrusteeNotificationLogRecord[],
  trusteeId: string,
  changedOn: string,
): TrusteeNotificationLogRecord | undefined {
  const changedAt = new Date(changedOn).getTime();
  let closest: { record: TrusteeNotificationLogRecord; delay: number } | undefined;
  for (const record of records) {
    if (record.trusteeId !== trusteeId) continue;
    const delay = new Date(record.loggedAt).getTime() - changedAt;
    if (delay < 0 || delay > EMAIL_MATCH_WINDOW_MS) continue;
    if (!closest || delay < closest.delay) closest = { record, delay };
  }
  return closest?.record;
}

/** Notification log records read for a page, and when they were read. */
export type EmailRecordsRead = {
  /** Records for any trustees; each row uses its own trustee's. */
  records: TrusteeNotificationLogRecord[];
  readOn: string;
};

/** Whether a change's log line could still arrive after the records were read. */
function withinMatchWindow(changedOn: string, readOn: string): boolean {
  return new Date(readOn).getTime() <= new Date(changedOn).getTime() + EMAIL_MATCH_WINDOW_MS;
}

/**
 * Adds the notification email outcome to each row a CAMS user caused. Sent means every address
 * was attempted with none failing; a failed address or no recipients is failed.
 *
 * A row whose outcome needs records is left without one when the records were not read, or when
 * none matches yet but its log line could still arrive: a report never stores a 'no-record' it
 * could not be sure of.
 */
export function assignEmailOutcomes(
  differences: TrusteeDataDifference[],
  emailRecords: TrusteeDataEmailRecords | undefined,
  read?: EmailRecordsRead,
): TrusteeDataDifference[] {
  return differences.map((row) => {
    const rule = ruleFor(row, emailRecords);
    let emailOutcome: TrusteeDataEmailOutcome | undefined;
    if ('needsRecords' in rule) {
      const match = read && matchingRecord(read.records, rule.trusteeId, rule.changedOn);
      if (match) emailOutcome = match.attempted > 0 && match.failed === 0 ? 'sent' : 'failed';
      else if (read && !withinMatchWindow(rule.changedOn, read.readOn)) emailOutcome = 'no-record';
    } else {
      emailOutcome = rule.outcome;
    }
    return emailOutcome ? { ...row, emailOutcome } : row;
  });
}
