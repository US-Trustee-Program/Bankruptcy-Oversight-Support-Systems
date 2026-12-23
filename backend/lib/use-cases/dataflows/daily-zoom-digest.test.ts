import { vi } from 'vitest';
import MockData from '@common/cams/test-utilities/mock-data';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { TrusteeChangeSet } from '@common/cams/notifications';
import { Trustee, TrusteeZoomInfoHistory, ZoomInfo } from '@common/cams/trustees';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../common-errors/not-found-error';
import { DailyZoomDigestState } from '../gateways.types';
import {
  TrusteeChangeNotificationSummary,
  TrusteeChangeNotificationUseCase,
} from '../notifications/trustee-change-notification';
import { NOTIFICATION_SEND_FAILURE_TAG } from '../notifications/notification-alert-tag';
import { MockOfficesGateway } from '../../testing/mock-gateways/mock.offices.gateway';
import { TrusteeAppointment } from '@common/cams/trustee-appointments';
import { DailyZoomDigestUseCase } from './daily-zoom-digest';

// 00:30 EST on Dec 8, so Dec 7 is the latest complete Eastern day.
const NOW = new Date('2026-12-08T05:30:00.000Z');
const DEC_6 = { start: '2026-12-06T05:00:00.000Z' };
const DEC_7 = { start: '2026-12-07T05:00:00.000Z', end: '2026-12-08T05:00:00.000Z' };

const OK: TrusteeChangeNotificationSummary = { attempted: 1, failed: 0, failures: [] };

const zoomA: ZoomInfo = {
  link: 'https://zoom.us/j/1111111111',
  phone: '555-555-1111',
  meetingId: '111111111',
  passcode: '1111111111',
  accountEmail: 'zoom-a@example.test',
};

function zoomRecord(
  trusteeId: string,
  updatedOn: string,
  before: ZoomInfo | undefined,
  after: ZoomInfo | undefined,
): TrusteeZoomInfoHistory {
  return {
    id: `${trusteeId}-${updatedOn}`,
    trusteeId,
    documentType: 'AUDIT_ZOOM_INFO',
    updatedOn,
    updatedBy: SYSTEM_USER_REFERENCE,
    before,
    after,
  };
}

function at(dayStart: string, hours: number): string {
  return new Date(Date.parse(dayStart) + hours * 60 * 60 * 1000).toISOString();
}

describe('DailyZoomDigestUseCase', () => {
  let context: ApplicationContext;
  let state: DailyZoomDigestState | undefined;
  let historyByDayStart: Record<string, TrusteeZoomInfoHistory[]>;
  let trustees: Trustee[];
  let appointments: TrusteeAppointment[];
  let notifySpy: ReturnType<typeof vi.spyOn>;

  function sentChangeSets(): TrusteeChangeSet[] {
    return notifySpy.mock.calls.map((call) => call[1] as TrusteeChangeSet);
  }

  function run() {
    return new DailyZoomDigestUseCase().run(context, NOW);
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    context.featureFlags['daily-zoom-change-email'] = true;

    state = { documentType: 'DAILY_ZOOM_DIGEST_STATE', lastProcessedDay: '2026-12-06' };
    historyByDayStart = {};
    trustees = [];
    appointments = [];

    // In-memory runtime-state document, so tests assert on what was persisted.
    vi.spyOn(MockMongoRepository.prototype, 'read').mockImplementation(async () => {
      if (!state) throw new NotFoundError('TEST');
      return { ...state };
    });
    vi.spyOn(MockMongoRepository.prototype, 'upsert').mockImplementation(async (data) => {
      state = { ...data };
      return data;
    });
    vi.spyOn(MockMongoRepository.prototype, 'setField').mockImplementation(
      async (_documentType: string, path: string, value: unknown) => {
        state = { documentType: 'DAILY_ZOOM_DIGEST_STATE', ...state, [path]: value };
      },
    );

    vi.spyOn(MockMongoRepository.prototype, 'listZoomHistoryBetween').mockImplementation(
      async (start: string) => historyByDayStart[start] ?? [],
    );
    vi.spyOn(MockMongoRepository.prototype, 'findTrusteesByIds').mockImplementation(
      async (ids: string[]) => trustees.filter((trustee) => ids.includes(trustee.trusteeId)),
    );
    vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockImplementation(
      async (ids: string[]) => appointments.filter((appt) => ids.includes(appt.trusteeId)),
    );
    vi.spyOn(MockOfficesGateway.prototype, 'getOffices');
    notifySpy = vi
      .spyOn(TrusteeChangeNotificationUseCase.prototype, 'notify')
      .mockResolvedValue(OK);
  });

  afterEach(() => {
    delete process.env.CAMS_FRONTEND_URL;
  });

  test('sends one digest for a trustee with a Zoom change', async () => {
    const after = { ...zoomA, meetingId: '222222222' };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', name: 'Henry Green', zoomInfo: after })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 3), zoomA, after)];

    await run();

    expect(MockMongoRepository.prototype.listZoomHistoryBetween).toHaveBeenCalledWith(
      DEC_7.start,
      DEC_7.end,
    );
    const [changeSet] = sentChangeSets();
    expect(sentChangeSets()).toHaveLength(1);
    expect(changeSet).toMatchObject({ trusteeId: 't-1', trusteeName: 'Henry Green' });
    expect(changeSet.digest?.day).toBe('2026-12-07');
  });

  test('several changes to one trustee in a day produce one digest; different trustees get separate digests', async () => {
    const t1Final = { ...zoomA, passcode: '3333333333', phone: '555-555-3333' };
    const zoomB = { ...zoomA, meetingId: '999999999' };
    trustees = [
      MockData.getTrustee({ trusteeId: 't-1', zoomInfo: t1Final }),
      MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomB }),
    ];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 2), zoomA, { ...zoomA, passcode: '3333333333' }),
      zoomRecord('t-2', at(DEC_7.start, 4), zoomA, zoomB),
      zoomRecord('t-1', at(DEC_7.start, 5), { ...zoomA, passcode: '3333333333' }, t1Final),
    ];

    await run();

    expect(
      sentChangeSets()
        .map((changeSet) => changeSet.trusteeId)
        .sort(),
    ).toEqual(['t-1', 't-2']);
  });

  test("previous value is the 'before' of the day's earliest record; current is the value at the end of the day, not a later edit", async () => {
    const valueB = { ...zoomA, meetingId: 'B' };
    const valueC = { ...zoomA, meetingId: 'C' };
    const savedNow = { ...valueC, passcode: '7777777777' };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: savedNow })];
    // Out of order on purpose: the repository does not sort.
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 6), valueB, valueC),
      zoomRecord('t-1', at(DEC_7.start, 1), { ...zoomA, meetingId: 'A' }, valueB),
    ];

    await run();

    const zoomItems = sentChangeSets()[0].digest!.zoom;
    expect(zoomItems).toEqual([
      { label: 'Link', current: zoomA.link },
      { label: 'Phone', current: zoomA.phone },
      { label: 'Meeting ID', current: 'C', previous: 'A' },
      { label: 'Passcode', current: zoomA.passcode },
      { label: 'Account Email', current: zoomA.accountEmail },
    ]);
  });

  test("a change undone after the day ended still shows that day's change", async () => {
    const changed = { ...zoomA, meetingId: 'B' };
    // Changed back after midnight, before the run: that belongs to the next day's email.
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), zoomA, changed)];

    await run();

    const [changeSet] = sentChangeSets();
    expect(changeSet.digest!.zoom).toContainEqual({
      label: 'Meeting ID',
      current: 'B',
      previous: zoomA.meetingId,
    });
  });

  test('a removed item has its previous value and no current value', async () => {
    const withoutAccountEmail = { ...zoomA, accountEmail: undefined };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: withoutAccountEmail })];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 1), zoomA, withoutAccountEmail),
    ];

    await run();

    expect(sentChangeSets()[0].digest!.zoom).toContainEqual({
      label: 'Account Email',
      current: '',
      previous: zoomA.accountEmail,
    });
  });

  test('removing all Zoom info shows every previous value with no current values', async () => {
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: undefined })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), zoomA, undefined)];

    await run();

    expect(sentChangeSets()[0].digest!.zoom).toContainEqual({
      label: 'Meeting ID',
      current: '',
      previous: zoomA.meetingId,
    });
  });

  test('lists the current public contact items', async () => {
    trustees = [
      MockData.getTrustee({
        trusteeId: 't-1',
        name: 'Henry Green',
        zoomInfo: zoomA,
        public: {
          companyName: 'Green Trustee LLC',
          address: {
            address1: '1 Main St',
            address2: 'Suite 2',
            city: 'Springfield',
            state: 'IL',
            zipCode: '62701',
            countryCode: 'US',
          },
          phones: [{ number: '555-555-1234', extension: '12', type: 'office' }],
          email: 'henry@example.test',
        },
      }),
    ];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(sentChangeSets()[0].digest!.publicContact).toEqual([
      { label: 'Name', current: 'Henry Green' },
      { label: 'Company', current: 'Green Trustee LLC' },
      { label: 'Address', current: '1 Main St\nSuite 2\nSpringfield, IL, 62701\nUS' },
      { label: 'Phone', current: '555-555-1234 x12' },
      { label: 'Email', current: 'henry@example.test' },
      { label: 'Website', current: '' },
    ]);
  });

  test('a trustee stored with an untyped phone shows it as the phone', async () => {
    const { phones: _phones, ...contact } = MockData.getPublicContact();
    const stored = { ...contact, phone: { number: '555-555-1234', extension: '12' } };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA, public: stored })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(sentChangeSets()[0].digest!.publicContact).toContainEqual({
      label: 'Phone',
      current: '555-555-1234 x12',
    });
  });

  test('public contact items the trustee does not have are listed empty', async () => {
    trustees = [
      MockData.getTrustee({
        trusteeId: 't-1',
        name: 'Henry Green',
        zoomInfo: zoomA,
        public: {
          address: {
            address1: '1 Main St',
            city: '',
            state: '',
            zipCode: '62701',
            countryCode: 'US',
          },
        },
      }),
    ];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(sentChangeSets()[0].digest!.publicContact).toEqual([
      { label: 'Name', current: 'Henry Green' },
      { label: 'Company', current: '' },
      { label: 'Address', current: '1 Main St\n62701\nUS' },
      { label: 'Phone', current: '' },
      { label: 'Email', current: '' },
      { label: 'Website', current: '' },
    ]);
  });

  test('a phone with no extension is listed without one', async () => {
    trustees = [
      MockData.getTrustee({
        trusteeId: 't-1',
        zoomInfo: zoomA,
        public: {
          ...MockData.getTrustee().public,
          phones: [{ number: '555-555-1234', type: 'office' }],
        },
      }),
    ];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(sentChangeSets()[0].digest!.publicContact).toContainEqual({
      label: 'Phone',
      current: '555-555-1234',
    });
  });

  test('includes the CAMS profile link when the frontend URL is configured', async () => {
    process.env.CAMS_FRONTEND_URL = 'https://cams.test/';
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(sentChangeSets()[0].profileLink).toBe('https://cams.test/trustees/t-1');
  });

  test('marks the day processed once every trustee was sent', async () => {
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(state).toEqual(
      expect.objectContaining({ lastProcessedDay: '2026-12-07', sentTrusteeIds: [] }),
    );
  });

  test('does not send twice for the same day when run again', async () => {
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();
    await run();

    expect(notifySpy).toHaveBeenCalledTimes(1);
  });

  test('after a crash partway through a day, resumes without re-sending trustees already sent', async () => {
    state = {
      documentType: 'DAILY_ZOOM_DIGEST_STATE',
      lastProcessedDay: '2026-12-06',
      sentTrusteeIds: ['t-1'],
    };
    trustees = [
      MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
      MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA }),
    ];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
      zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
    ];

    await run();

    expect(sentChangeSets().map((changeSet) => changeSet.trusteeId)).toEqual(['t-2']);
  });

  test('records each trustee as sent as soon as its email goes out', async () => {
    trustees = [
      MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
      MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA }),
    ];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
      zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
    ];
    let stateDuringSecondSend: DailyZoomDigestState | undefined;
    notifySpy.mockResolvedValueOnce(OK).mockImplementationOnce(async () => {
      stateDuringSecondSend = state && {
        ...state,
        sentTrusteeIds: [...(state.sentTrusteeIds ?? [])],
      };
      return OK;
    });

    await run();

    expect(stateDuringSecondSend).toEqual(
      expect.objectContaining({ lastProcessedDay: '2026-12-06', sentTrusteeIds: ['t-1'] }),
    );
  });

  test('a trustee whose send failed is retried on the next run and holds the day open', async () => {
    trustees = [
      MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
      MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA }),
    ];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
      zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
    ];
    notifySpy.mockImplementation(async (_context, changeSet: TrusteeChangeSet) =>
      changeSet.trusteeId === 't-2'
        ? {
            attempted: 1,
            failed: 1,
            failures: [{ address: 'x@example.test', reason: 'connection', message: 'ACS down' }],
          }
        : OK,
    );
    const errorSpy = vi.spyOn(context.logger, 'error');

    await run();

    expect(state).toEqual(
      expect.objectContaining({ lastProcessedDay: '2026-12-06', sentTrusteeIds: ['t-1'] }),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(NOTIFICATION_SEND_FAILURE_TAG),
      expect.anything(),
    );

    notifySpy.mockClear();
    notifySpy.mockResolvedValue(OK);
    await run();

    expect(sentChangeSets().map((changeSet) => changeSet.trusteeId)).toEqual(['t-2']);
    expect(state?.lastProcessedDay).toBe('2026-12-07');
  });

  test('an earlier trustee whose send failed does not stop later trustees that day', async () => {
    trustees = [
      MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
      MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA }),
    ];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
      zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
    ];
    notifySpy.mockImplementation(async (_context, changeSet: TrusteeChangeSet) =>
      changeSet.trusteeId === 't-1'
        ? {
            attempted: 1,
            failed: 1,
            failures: [{ address: 'x@example.test', reason: 'connection', message: 'ACS down' }],
          }
        : OK,
    );

    const summary = await run();

    expect(sentChangeSets().map((changeSet) => changeSet.trusteeId)).toEqual(['t-1', 't-2']);
    expect(state).toEqual(
      expect.objectContaining({ lastProcessedDay: '2026-12-06', sentTrusteeIds: ['t-2'] }),
    );
    expect(summary).toEqual({ daysProcessed: [], sent: 1, failed: 1 });
  });

  test('a send that throws is retried on the next run without stopping later trustees', async () => {
    trustees = [
      MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
      MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA }),
    ];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
      zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
    ];
    notifySpy.mockRejectedValueOnce(new Error('routing lookup failed')).mockResolvedValue(OK);
    const errorSpy = vi.spyOn(context.logger, 'error');

    const summary = await run();

    expect(summary).toEqual({ daysProcessed: [], sent: 1, failed: 1 });
    expect(state?.sentTrusteeIds).toEqual(['t-2']);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(NOTIFICATION_SEND_FAILURE_TAG),
      expect.anything(),
    );
  });

  test('a trustee whose email cannot be built is skipped with an alert and does not hold the day', async () => {
    const broken = MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA });
    (broken as { public?: unknown }).public = undefined;
    trustees = [broken, MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
      zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
    ];
    const errorSpy = vi.spyOn(context.logger, 'error');

    const summary = await run();

    expect(sentChangeSets().map((changeSet) => changeSet.trusteeId)).toEqual(['t-2']);
    expect(summary).toEqual({ daysProcessed: ['2026-12-07'], sent: 1, failed: 0 });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(NOTIFICATION_SEND_FAILURE_TAG),
      expect.anything(),
    );
  });

  test('a trustee with no mailing list resolved does not hold the day open', async () => {
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
    notifySpy.mockResolvedValue({
      attempted: 0,
      failed: 1,
      failures: [{ reason: 'skipped', message: 'no mailing list' }],
    });

    await run();

    expect(state?.lastProcessedDay).toBe('2026-12-07');
  });

  test('a recipient the email service rejects does not hold the day open or resend to the others', async () => {
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
    notifySpy.mockResolvedValue({
      attempted: 2,
      failed: 1,
      failures: [{ address: 'x@example.test', reason: 'send', message: 'suppressed recipient' }],
    });

    await run();
    await run();

    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(state?.lastProcessedDay).toBe('2026-12-07');
  });

  test('missed days are processed oldest first, one email per trustee per day', async () => {
    state = { documentType: 'DAILY_ZOOM_DIGEST_STATE', lastProcessedDay: '2026-12-05' };
    const changed = { ...zoomA, meetingId: '222222222' };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: changed })];
    historyByDayStart[DEC_6.start] = [zoomRecord('t-1', at(DEC_6.start, 1), undefined, zoomA)];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), zoomA, changed)];

    const summary = await run();

    expect(sentChangeSets().map((changeSet) => changeSet.digest?.day)).toEqual([
      '2026-12-06',
      '2026-12-07',
    ]);
    expect(state?.lastProcessedDay).toBe('2026-12-07');
    expect(summary).toEqual({ daysProcessed: ['2026-12-06', '2026-12-07'], sent: 2, failed: 0 });
  });

  test('a failed send holds back later days until it succeeds', async () => {
    state = { documentType: 'DAILY_ZOOM_DIGEST_STATE', lastProcessedDay: '2026-12-05' };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_6.start] = [zoomRecord('t-1', at(DEC_6.start, 1), undefined, zoomA)];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
    notifySpy.mockResolvedValue({
      attempted: 1,
      failed: 1,
      failures: [{ address: 'x@example.test', reason: 'connection', message: 'ACS down' }],
    });

    const summary = await run();

    expect(sentChangeSets().map((changeSet) => changeSet.digest?.day)).toEqual(['2026-12-06']);
    expect(state?.lastProcessedDay).toBe('2026-12-05');
    expect(summary).toEqual({ daysProcessed: [], sent: 0, failed: 1 });
  });

  test('trustees sent for a resumed day are still emailed for the following day', async () => {
    state = {
      documentType: 'DAILY_ZOOM_DIGEST_STATE',
      lastProcessedDay: '2026-12-05',
      sentTrusteeIds: ['t-1'],
    };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_6.start] = [zoomRecord('t-1', at(DEC_6.start, 1), undefined, zoomA)];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(sentChangeSets().map((changeSet) => changeSet.digest?.day)).toEqual(['2026-12-07']);
  });

  test('a state read failure other than not-found stops the run without sending', async () => {
    vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(new Error('db down'));
    const before = { ...state };

    await expect(run()).rejects.toThrow('db down');

    expect(notifySpy).not.toHaveBeenCalled();
    expect(state).toEqual(before);
  });

  test.each([undefined, 'javascript:alert(1)', 'cams.test'])(
    'omits the profile link when the frontend URL is %s',
    async (url) => {
      if (url) process.env.CAMS_FRONTEND_URL = url;
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

      await run();

      expect(sentChangeSets()[0].profileLink).toBeUndefined();
    },
  );

  test('a first run with no saved state processes only the latest complete day', async () => {
    state = undefined;
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_6.start] = [zoomRecord('t-1', at(DEC_6.start, 1), undefined, zoomA)];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(sentChangeSets().map((changeSet) => changeSet.digest?.day)).toEqual(['2026-12-07']);
    expect(state?.lastProcessedDay).toBe('2026-12-07');
  });

  test('a first run that dies partway resumes the same day on the next run', async () => {
    state = undefined;
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
    vi.mocked(MockMongoRepository.prototype.listZoomHistoryBetween).mockRejectedValueOnce(
      new Error('process died'),
    );

    await expect(run()).rejects.toThrow('process died');

    expect(state?.lastProcessedDay).toBe('2026-12-06');
  });

  test('with the flag off, sends nothing and advances the processed day so a later turn-on does not backfill', async () => {
    context.featureFlags['daily-zoom-change-email'] = false;
    state = { documentType: 'DAILY_ZOOM_DIGEST_STATE', lastProcessedDay: '2026-12-04' };
    trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];

    await run();

    expect(notifySpy).not.toHaveBeenCalled();
    expect(MockMongoRepository.prototype.listZoomHistoryBetween).not.toHaveBeenCalled();
    expect(state).toEqual(
      expect.objectContaining({ lastProcessedDay: '2026-12-07', sentTrusteeIds: [] }),
    );
  });

  test('a trustee that no longer exists is skipped with a warning and does not block the rest', async () => {
    trustees = [MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA })];
    historyByDayStart[DEC_7.start] = [
      zoomRecord('t-gone', at(DEC_7.start, 1), undefined, zoomA),
      zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
    ];
    const warnSpy = vi.spyOn(context.logger, 'warn');

    await run();

    expect(sentChangeSets().map((changeSet) => changeSet.trusteeId)).toEqual(['t-2']);
    expect(warnSpy).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('t-gone'));
    expect(state?.lastProcessedDay).toBe('2026-12-07');
  });

  test('a day with no Zoom changes sends nothing and is marked processed', async () => {
    await run();

    expect(notifySpy).not.toHaveBeenCalled();
    expect(state?.lastProcessedDay).toBe('2026-12-07');
  });

  describe('changes that cancel out (net zero)', () => {
    test('an item added and removed the same day sends nothing', async () => {
      const withoutPasscode: ZoomInfo = { ...zoomA, passcode: '' };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: withoutPasscode })];
      historyByDayStart[DEC_7.start] = [
        zoomRecord('t-1', at(DEC_7.start, 1), withoutPasscode, zoomA),
        zoomRecord('t-1', at(DEC_7.start, 2), zoomA, withoutPasscode),
      ];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
    });

    test.each([
      ['the start-of-day value', { ...zoomA }],
      // Edited again after the day ended; that edit belongs to the next day's email.
      ['a later edit', { ...zoomA, meetingId: 'B' }],
    ])(
      'an item changed and changed back the same day sends nothing, with the current record at %s',
      async (_label, current) => {
        const changed = { ...zoomA, meetingId: 'B' };
        trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: current })];
        historyByDayStart[DEC_7.start] = [
          zoomRecord('t-1', at(DEC_7.start, 1), zoomA, changed),
          zoomRecord('t-1', at(DEC_7.start, 2), changed, zoomA),
        ];

        await run();

        expect(notifySpy).not.toHaveBeenCalled();
      },
    );

    test("one item cancelling out does not hide another item's change", async () => {
      const meetingChanged = { ...zoomA, meetingId: 'B' };
      const final = { ...zoomA, phone: '555-555-9999' };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: final })];
      historyByDayStart[DEC_7.start] = [
        zoomRecord('t-1', at(DEC_7.start, 1), zoomA, meetingChanged),
        zoomRecord('t-1', at(DEC_7.start, 2), meetingChanged, final),
      ];

      await run();

      const zoomItems = sentChangeSets()[0].digest!.zoom;
      expect(zoomItems).toContainEqual({
        label: 'Phone',
        current: '555-555-9999',
        previous: zoomA.phone,
      });
      expect(zoomItems).toContainEqual({ label: 'Meeting ID', current: zoomA.meetingId });
    });

    test('a trustee whose changes cancel out does not hold the day open or block others', async () => {
      const changed = { ...zoomA, meetingId: 'B' };
      trustees = [
        MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
        MockData.getTrustee({ trusteeId: 't-2', zoomInfo: changed }),
      ];
      historyByDayStart[DEC_7.start] = [
        zoomRecord('t-1', at(DEC_7.start, 1), zoomA, changed),
        zoomRecord('t-1', at(DEC_7.start, 2), changed, zoomA),
        zoomRecord('t-2', at(DEC_7.start, 3), zoomA, changed),
      ];
      const infoSpy = vi.spyOn(context.logger, 'info');

      await run();

      expect(sentChangeSets().map((changeSet) => changeSet.trusteeId)).toEqual(['t-2']);
      expect(infoSpy).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('t-1'));
      expect(state?.lastProcessedDay).toBe('2026-12-07');
    });
  });

  describe('offices and chapters', () => {
    function appointment(trusteeId: string, divisionCode: string, override = {}) {
      return MockData.getTrusteeAppointment({
        trusteeId,
        divisionCode,
        divisionCodes: [divisionCode],
        ...override,
      });
    }

    test("each trustee's email lists the offices and chapters of that trustee's own active appointments", async () => {
      trustees = [
        MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
        MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA }),
      ];
      historyByDayStart[DEC_7.start] = [
        zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
        zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
      ];
      appointments = [
        appointment('t-1', '081', { chapter: '7' }),
        appointment('t-2', '111', { chapter: '13', appointmentType: 'standing' }),
      ];

      await run();

      const digests = Object.fromEntries(
        sentChangeSets().map((changeSet) => [changeSet.trusteeId, changeSet.digest]),
      );
      expect(digests['t-1']).toEqual(
        expect.objectContaining({ offices: ['Manhattan (Region 2)'], chapters: ['7'] }),
      );
      expect(digests['t-2']).toEqual(
        expect.objectContaining({ offices: ['Wilmington (Region 3)'], chapters: ['13'] }),
      );
    });

    test('a trustee with no active appointments gets no offices and no chapters', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
      appointments = [appointment('t-1', '081', { status: 'inactive' })];

      await run();

      expect(sentChangeSets()[0].digest).toEqual(
        expect.objectContaining({ offices: [], chapters: [] }),
      );
    });

    test('chapters on the digest do not change routing', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
      appointments = [appointment('t-1', '081', { chapter: '7' })];

      await run();

      expect(sentChangeSets()[0].chapters).toBeUndefined();
    });

    test('logs a division code with no office and lists the offices that do map', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
      appointments = [appointment('t-1', '999'), appointment('t-1', '081')];
      const warnSpy = vi.spyOn(context.logger, 'warn');

      await run();

      expect(sentChangeSets()[0].digest?.offices).toEqual(['Manhattan (Region 2)']);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringMatching(/t-1.*999|999.*t-1/),
      );
    });

    test("loads offices once per run and appointments once per day for that day's trustees", async () => {
      state = { documentType: 'DAILY_ZOOM_DIGEST_STATE', lastProcessedDay: '2026-12-05' };
      trustees = [
        MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA }),
        MockData.getTrustee({ trusteeId: 't-2', zoomInfo: zoomA }),
      ];
      historyByDayStart[DEC_6.start] = [zoomRecord('t-1', at(DEC_6.start, 1), undefined, zoomA)];
      historyByDayStart[DEC_7.start] = [
        zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA),
        zoomRecord('t-2', at(DEC_7.start, 2), undefined, zoomA),
      ];

      await run();

      expect(MockOfficesGateway.prototype.getOffices).toHaveBeenCalledTimes(1);
      expect(MockMongoRepository.prototype.getAppointmentsByTrusteeIds).toHaveBeenCalledTimes(2);
      expect(MockMongoRepository.prototype.getAppointmentsByTrusteeIds).toHaveBeenNthCalledWith(1, [
        't-1',
      ]);
      expect(MockMongoRepository.prototype.getAppointmentsByTrusteeIds).toHaveBeenNthCalledWith(2, [
        't-1',
        't-2',
      ]);
    });

    test.each([
      ['a resumed run', '2026-12-06'],
      ['a first run', undefined],
    ])(
      'if offices cannot be loaded on %s, the run fails before sending and progress is unchanged',
      async (_label, lastProcessedDay) => {
        state = lastProcessedDay
          ? { documentType: 'DAILY_ZOOM_DIGEST_STATE', lastProcessedDay }
          : undefined;
        trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
        historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
        vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockRejectedValue(
          new Error('dxtr down'),
        );
        const before = state && { ...state };

        await expect(run()).rejects.toThrow('dxtr down');

        expect(notifySpy).not.toHaveBeenCalled();
        expect(state).toEqual(before);
      },
    );

    test('a trustee with only appointment changes and no Zoom change gets no email', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
      appointments = [appointment('t-1', '081', { updatedOn: at(DEC_7.start, 1) })];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
      expect(state?.lastProcessedDay).toBe('2026-12-07');
    });
  });
});
