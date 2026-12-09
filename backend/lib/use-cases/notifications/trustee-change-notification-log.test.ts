import { describe, expect, test } from 'vitest';
import { LoggerImpl } from '../../adapters/services/logger.service';
import {
  NOTIFICATION_LOG_LINE_MARKER,
  notificationCompleteMessage,
  notificationNoRecipientsMessage,
  parseNotificationLogLine,
} from './trustee-change-notification-log';

const TRUSTEE_ID = '6c1a9f2e-0b7d-4d3a-9e55-2f1c8b7a4d10';

/** The line as it reaches Log Analytics: LoggerImpl adds the level, module and invocation. */
function asLogged(message: string): string {
  let line = '';
  new LoggerImpl('invocation-1', (text: string) => {
    line = text;
  }).info('TRUSTEE-CHANGE-NOTIFICATION', message);
  return line;
}

describe('trustee change notification log lines', () => {
  test('the wording the trustee data report depends on is unchanged', () => {
    expect(notificationCompleteMessage(TRUSTEE_ID, 2, 1)).toEqual(
      `Trustee change notification for trusteeId '${TRUSTEE_ID}' complete: attempted 2, failed 1.`,
    );
    expect(notificationNoRecipientsMessage(TRUSTEE_ID)).toEqual(
      `Trustee change notification for trusteeId '${TRUSTEE_ID}' sent to 0 recipients; no mailing list resolved.`,
    );
  });

  test('both lines contain the text the log query filters on', () => {
    expect(notificationCompleteMessage(TRUSTEE_ID, 12, 10)).toContain(NOTIFICATION_LOG_LINE_MARKER);
    expect(notificationNoRecipientsMessage(TRUSTEE_ID)).toContain(NOTIFICATION_LOG_LINE_MARKER);
  });

  test('parses a complete line with multi-digit counts', () => {
    expect(
      parseNotificationLogLine(asLogged(notificationCompleteMessage(TRUSTEE_ID, 12, 10))),
    ).toEqual({ trusteeId: TRUSTEE_ID, attempted: 12, failed: 10 });
  });

  test('parses a complete line as logged', () => {
    expect(
      parseNotificationLogLine(asLogged(notificationCompleteMessage(TRUSTEE_ID, 3, 0))),
    ).toEqual({ trusteeId: TRUSTEE_ID, attempted: 3, failed: 0 });
  });

  test('parses a no-recipients line as logged as nothing attempted', () => {
    expect(parseNotificationLogLine(asLogged(notificationNoRecipientsMessage(TRUSTEE_ID)))).toEqual(
      {
        trusteeId: TRUSTEE_ID,
        attempted: 0,
        failed: 0,
      },
    );
  });

  test('ignores other lines', () => {
    expect(parseNotificationLogLine(asLogged('Something else happened.'))).toBeUndefined();
    expect(
      parseNotificationLogLine(
        asLogged(`Trustee change notification for trusteeId '${TRUSTEE_ID}' started.`),
      ),
    ).toBeUndefined();
  });
});
