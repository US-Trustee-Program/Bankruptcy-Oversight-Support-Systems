/**
 * The per-trustee log lines a trustee change notification ends with. The trustee data report
 * (CAMS-977) reads them back from Log Analytics to tell whether the Office of Oversight was
 * emailed, so their wording is a contract: change the parser with it.
 */

export function notificationCompleteMessage(
  trusteeId: string,
  attempted: number,
  failed: number,
): string {
  return `Trustee change notification for trusteeId '${trusteeId}' complete: attempted ${attempted}, failed ${failed}.`;
}

export function notificationNoRecipientsMessage(trusteeId: string): string {
  return `Trustee change notification for trusteeId '${trusteeId}' sent to 0 recipients; no mailing list resolved.`;
}

/** Text every notification line contains, for a coarse filter before parsing. */
export const NOTIFICATION_LOG_LINE_MARKER = 'Trustee change notification for trusteeId';

const LINE_PATTERN =
  /Trustee change notification for trusteeId '([^']+)' (?:complete: attempted (\d+), failed (\d+)\.|sent to 0 recipients; no mailing list resolved\.)/;

export type ParsedNotificationLogLine = { trusteeId: string; attempted: number; failed: number };

/** Reads either line from a logged message, or undefined for any other message. */
export function parseNotificationLogLine(line: string): ParsedNotificationLogLine | undefined {
  const match = LINE_PATTERN.exec(line);
  if (!match) return undefined;
  const [, trusteeId, attempted, failed] = match;
  return {
    trusteeId,
    attempted: attempted === undefined ? 0 : Number(attempted),
    failed: failed === undefined ? 0 : Number(failed),
  };
}
