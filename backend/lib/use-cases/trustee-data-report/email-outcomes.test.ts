import { describe, expect, test } from 'vitest';
import {
  TrusteeDataCause,
  TrusteeDataDifference,
  TrusteeDataEmailRecords,
} from '@common/cams/trustee-data-report';
import { TrusteeNotificationLogRecord } from '../gateways.types';
import {
  assignEmailOutcomes,
  EMAIL_MATCH_WINDOW_MINUTES,
  emailRecordsFrom,
  NOTIFICATION_EMAILS_BEGAN,
  PER_TRUSTEE_LOGGING_BEGAN,
  emailRecordLookups,
} from './email-outcomes';

const TRUSTEE_ID = 'trustee-1';
const CHANGED_ON = '2026-11-25T15:00:00.000Z';
const RECORDS: TrusteeDataEmailRecords = { available: true, from: '2026-10-01T00:00:00.000Z' };

function row(
  cause?: TrusteeDataCause,
  override: Partial<TrusteeDataDifference> = {},
): TrusteeDataDifference {
  return {
    kind: 'field',
    field: 'phone',
    camsTrusteeId: TRUSTEE_ID,
    todIds: ['1'],
    trusteeName: 'Jane Doe',
    ...(cause ? { cause } : {}),
    ...override,
  };
}

const changedOn = (updatedOn: string): TrusteeDataCause => ({
  type: 'changed-in-cams',
  updatedBy: 'Editor',
  updatedOn,
});

function record(
  loggedAt: string,
  attempted = 1,
  failed = 0,
  trusteeId = TRUSTEE_ID,
): TrusteeNotificationLogRecord {
  return { trusteeId, loggedAt, attempted, failed };
}

const minutesAfter = (iso: string, minutes: number) =>
  new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();

// Records read well after every change in these tests, so the match window has passed.
const READ_ON = '2026-12-01T00:00:00.000Z';

function outcomeOf(
  difference: TrusteeDataDifference,
  records: TrusteeNotificationLogRecord[] = [],
  emailRecords: TrusteeDataEmailRecords | undefined = RECORDS,
) {
  return assignEmailOutcomes([difference], emailRecords, { records, readOn: READ_ON })[0]
    .emailOutcome;
}

describe('email outcomes', () => {
  test('emails began when CAMS-768 closed and per-trustee logging began 2026-09-07', () => {
    expect(NOTIFICATION_EMAILS_BEGAN).toEqual('2026-07-08T00:00:00.000Z');
    expect(PER_TRUSTEE_LOGGING_BEGAN).toEqual('2026-09-07T00:00:00.000Z');
    expect(EMAIL_MATCH_WINDOW_MINUTES).toEqual(15);
  });

  describe('emailRecordsFrom', () => {
    test('is the earliest record when it is later than per-trustee logging', () => {
      expect(emailRecordsFrom('2026-11-01T04:00:00.000Z')).toEqual({
        available: true,
        from: '2026-11-01T04:00:00.000Z',
      });
    });

    test('is when per-trustee logging began when records go back further', () => {
      expect(emailRecordsFrom('2026-08-01T00:00:00.000Z')).toEqual({
        available: true,
        from: PER_TRUSTEE_LOGGING_BEGAN,
      });
    });

    test('is not available when the workspace holds no record', () => {
      expect(emailRecordsFrom(undefined)).toEqual({ available: false });
    });
  });

  test('a change before emails began is before-emails, even without records', () => {
    const beforeEmails = row(changedOn('2026-07-07T23:59:59.999Z'));
    expect(outcomeOf(beforeEmails)).toEqual('before-emails');
    expect(outcomeOf(beforeEmails, [], { available: false })).toEqual('before-emails');
    expect(assignEmailOutcomes([beforeEmails], undefined)[0].emailOutcome).toEqual('before-emails');
  });

  test('a change when emails began is older-than-records when records start later', () => {
    expect(outcomeOf(row(changedOn(NOTIFICATION_EMAILS_BEGAN)))).toEqual('older-than-records');
  });

  test('a change just before records begin is older-than-records; at the start it is checked against the records', () => {
    expect(outcomeOf(row(changedOn('2026-09-30T23:59:59.999Z')))).toEqual('older-than-records');
    expect(outcomeOf(row(changedOn(RECORDS.from as string)))).toEqual('no-record');
  });

  test('sent when the closest matching record attempted every address with no failure', () => {
    expect(
      outcomeOf(row(changedOn(CHANGED_ON)), [record(minutesAfter(CHANGED_ON, 1), 2, 0)]),
    ).toEqual('sent');
  });

  test('failed when any address failed', () => {
    expect(
      outcomeOf(row(changedOn(CHANGED_ON)), [record(minutesAfter(CHANGED_ON, 1), 3, 1)]),
    ).toEqual('failed');
  });

  test('failed when no mailing list resolved, so nothing was attempted', () => {
    expect(
      outcomeOf(row(changedOn(CHANGED_ON)), [record(minutesAfter(CHANGED_ON, 1), 0, 0)]),
    ).toEqual('failed');
  });

  test('a record at the change time or at the window edge matches; one past it does not', () => {
    const difference = row(changedOn(CHANGED_ON));
    expect(outcomeOf(difference, [record(CHANGED_ON)])).toEqual('sent');
    expect(
      outcomeOf(difference, [record(minutesAfter(CHANGED_ON, EMAIL_MATCH_WINDOW_MINUTES))]),
    ).toEqual('sent');
    expect(
      outcomeOf(difference, [
        record(
          new Date(
            new Date(minutesAfter(CHANGED_ON, EMAIL_MATCH_WINDOW_MINUTES)).getTime() + 1,
          ).toISOString(),
        ),
      ]),
    ).toEqual('no-record');
  });

  test('a record before the change, or for another trustee, does not match', () => {
    const difference = row(changedOn(CHANGED_ON));
    expect(outcomeOf(difference, [record(minutesAfter(CHANGED_ON, -1))])).toEqual('no-record');
    expect(outcomeOf(difference, [record(minutesAfter(CHANGED_ON, 1), 1, 0, 'trustee-2')])).toEqual(
      'no-record',
    );
  });

  test('the closest record after the change decides, whatever order the records come in', () => {
    const difference = row(changedOn(CHANGED_ON));
    expect(
      outcomeOf(difference, [
        record(minutesAfter(CHANGED_ON, 10), 1, 0),
        record(minutesAfter(CHANGED_ON, 2), 1, 1),
      ]),
    ).toEqual('failed');
    expect(
      outcomeOf(difference, [
        record(minutesAfter(CHANGED_ON, 2), 1, 0),
        record(minutesAfter(CHANGED_ON, 10), 1, 1),
      ]),
    ).toEqual('sent');
  });

  test('a change still within the match window when records were read has no outcome yet', () => {
    const difference = row(changedOn(CHANGED_ON));
    const readOn = minutesAfter(CHANGED_ON, EMAIL_MATCH_WINDOW_MINUTES);
    const assign = (records: TrusteeNotificationLogRecord[], at: string) =>
      assignEmailOutcomes([difference], RECORDS, { records, readOn: at })[0].emailOutcome;

    expect(assign([], readOn)).toBeUndefined();
    expect(assign([], minutesAfter(readOn, 1))).toEqual('no-record');
    // A record that has already arrived still decides.
    expect(assign([record(minutesAfter(CHANGED_ON, 1))], readOn)).toEqual('sent');
  });

  test('record-dependent rows have no outcome when the records could not be read', () => {
    expect(
      assignEmailOutcomes([row(changedOn(CHANGED_ON))], RECORDS)[0].emailOutcome,
    ).toBeUndefined();
    // Rules that need no records still apply.
    expect(
      assignEmailOutcomes([row(changedOn('2026-06-01T00:00:00.000Z'))], RECORDS)[0].emailOutcome,
    ).toEqual('before-emails');
  });

  test('record-dependent rows have no outcome when records are not available', () => {
    expect(outcomeOf(row(changedOn(CHANGED_ON)), [], { available: false })).toBeUndefined();
    // A run started before Slice 4 has no emailRecords.
    expect(
      assignEmailOutcomes([row(changedOn(CHANGED_ON))], undefined)[0].emailOutcome,
    ).toBeUndefined();
  });

  test('a trustee created in CAMS is labeled no-email-for-new-trustees, even without records', () => {
    const created = row(
      { type: 'created-in-cams', updatedBy: 'Editor', updatedOn: CHANGED_ON },
      { kind: 'cams-only', field: undefined, todIds: [] },
    );
    expect(outcomeOf(created)).toEqual('no-email-for-new-trustees');
    expect(outcomeOf(created, [], { available: false })).toEqual('no-email-for-new-trustees');
  });

  test('an internal contact change is labeled no-email-for-internal-contact-changes, even without records', () => {
    const internal = row(changedOn('2026-06-01T00:00:00.000Z'), { field: 'internalAddress' });
    expect(outcomeOf(internal)).toEqual('no-email-for-internal-contact-changes');
    expect(outcomeOf(internal, [], { available: false })).toEqual(
      'no-email-for-internal-contact-changes',
    );
    expect(emailRecordLookups([internal], RECORDS)).toEqual([]);
  });

  test('an appointment created in CAMS gets an outcome from the records', () => {
    const created = row(
      { type: 'created-in-cams', updatedBy: 'Editor', updatedOn: CHANGED_ON },
      { kind: 'appointment-cams-only', field: undefined },
    );
    expect(outcomeOf(created, [record(minutesAfter(CHANGED_ON, 1))])).toEqual('sent');
  });

  test('since-load rows and rows without a cause have no outcome', () => {
    expect(outcomeOf(row({ type: 'since-load' }))).toBeUndefined();
    expect(outcomeOf(row(undefined, { kind: 'tod-only', field: undefined }))).toBeUndefined();
  });

  describe('emailRecordLookups', () => {
    test('lists the trustee and change time of only the rows whose outcome depends on the records', () => {
      const differences = [
        row(changedOn(CHANGED_ON)),
        row(changedOn('2026-06-01T00:00:00.000Z')),
        row(changedOn('2026-09-15T00:00:00.000Z')),
        row({ type: 'since-load' }),
        row(
          { type: 'created-in-cams', updatedBy: 'Editor', updatedOn: CHANGED_ON },
          { kind: 'cams-only', field: undefined },
        ),
      ];
      expect(emailRecordLookups(differences, RECORDS)).toEqual([
        { trusteeId: TRUSTEE_ID, changedOn: CHANGED_ON },
      ]);
    });

    test('lists none when records are not available', () => {
      expect(emailRecordLookups([row(changedOn(CHANGED_ON))], { available: false })).toEqual([]);
    });
  });
});
