import { vi } from 'vitest';
import MockData from '@common/cams/test-utilities/mock-data';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { TrusteeChangeSet, TrusteeDigestItem } from '@common/cams/notifications';
import {
  PublicContactSnapshot,
  Trustee,
  TrusteeAppointmentHistory,
  TrusteeDigestHistory,
  TrusteeNameHistory,
  TrusteePublicContactHistory,
  TrusteeZoomInfoHistory,
  ZoomInfo,
} from '@common/cams/trustees';
import { PublicContactInformation, TypedPhoneNumber } from '@common/cams/contact';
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

function nameRecord(
  trusteeId: string,
  updatedOn: string,
  before: string | undefined,
  after: string | undefined,
): TrusteeNameHistory {
  return {
    id: `${trusteeId}-name-${updatedOn}`,
    trusteeId,
    documentType: 'AUDIT_NAME',
    updatedOn,
    updatedBy: SYSTEM_USER_REFERENCE,
    before,
    after,
  };
}

function contactRecord(
  trusteeId: string,
  updatedOn: string,
  before: PublicContactSnapshot | undefined,
  after: PublicContactSnapshot | undefined,
): TrusteePublicContactHistory {
  return {
    id: `${trusteeId}-contact-${updatedOn}`,
    trusteeId,
    documentType: 'AUDIT_PUBLIC_CONTACT',
    updatedOn,
    updatedBy: SYSTEM_USER_REFERENCE,
    before,
    after,
  };
}

function officePhone(number: string, extension?: string): TypedPhoneNumber[] {
  return [{ number, ...(extension && { extension }), type: 'office' }];
}

const contactA: PublicContactInformation = {
  companyName: 'Green Trustee LLC',
  address: {
    address1: '1 Main St',
    city: 'Springfield',
    state: 'IL',
    zipCode: '62701',
    countryCode: 'US',
  },
  phones: officePhone('555-555-0001'),
  email: 'henry@example.test',
  website: 'https://green.example.test',
};

function at(dayStart: string, hours: number): string {
  return new Date(Date.parse(dayStart) + hours * 60 * 60 * 1000).toISOString();
}

describe('DailyZoomDigestUseCase', () => {
  let context: ApplicationContext;
  let state: DailyZoomDigestState | undefined;
  let historyByDayStart: Record<string, TrusteeDigestHistory[]>;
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
    context.featureFlags['trustee-public-office-fax'] = false;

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

    // Every record filed under any day, filtered to the requested range like the repository.
    vi.spyOn(MockMongoRepository.prototype, 'listDigestHistoryBetween').mockImplementation(
      async (start: string, end: string) =>
        Object.values(historyByDayStart)
          .flat()
          .filter((record) => record.updatedOn >= start && record.updatedOn < end),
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

    expect(MockMongoRepository.prototype.listDigestHistoryBetween).toHaveBeenCalledWith(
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
    vi.mocked(MockMongoRepository.prototype.listDigestHistoryBetween).mockRejectedValueOnce(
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
    expect(MockMongoRepository.prototype.listDigestHistoryBetween).not.toHaveBeenCalled();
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

  describe('name and public contact changes (CAMS-990)', () => {
    function changedItems(changeSet: TrusteeChangeSet) {
      return [...changeSet.digest!.publicContact, ...changeSet.digest!.zoom].filter(
        (item) => item.previous !== undefined,
      );
    }

    test('a name change alone sends one digest showing the name change', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', name: 'Henry Gray', zoomInfo: zoomA })];
      historyByDayStart[DEC_7.start] = [
        nameRecord('t-1', at(DEC_7.start, 1), 'Henry Green', 'Henry Gray'),
      ];

      await run();

      expect(sentChangeSets()).toHaveLength(1);
      expect(changedItems(sentChangeSets()[0])).toEqual([
        { label: 'Name', current: 'Henry Gray', previous: 'Henry Green' },
      ]);
    });

    test("the name shows the day's last value, not a later edit, with its value before the day's first change", async () => {
      // Renamed again after the day ended; that edit belongs to the next day's email.
      trustees = [MockData.getTrustee({ trusteeId: 't-1', name: 'Henry Brown', zoomInfo: zoomA })];
      // Out of order on purpose: the repository does not sort.
      historyByDayStart[DEC_7.start] = [
        nameRecord('t-1', at(DEC_7.start, 6), 'Henry Gray', 'Henry Grey'),
        nameRecord('t-1', at(DEC_7.start, 1), 'Henry Green', 'Henry Gray'),
      ];

      await run();

      expect(sentChangeSets()[0].digest!.publicContact[0]).toEqual({
        label: 'Name',
        current: 'Henry Grey',
        previous: 'Henry Green',
      });
    });

    test('a trustee created that day sends a digest showing the name and contact as added', async () => {
      trustees = [
        MockData.getTrustee({
          trusteeId: 't-1',
          name: 'Henry Green',
          zoomInfo: undefined,
          public: contactA,
        }),
      ];
      // Creating a trustee writes history with no "before" value.
      historyByDayStart[DEC_7.start] = [
        nameRecord('t-1', at(DEC_7.start, 1), undefined, 'Henry Green'),
        contactRecord('t-1', at(DEC_7.start, 1), undefined, contactA),
      ];

      await run();

      expect(sentChangeSets()).toHaveLength(1);
      expect(changedItems(sentChangeSets()[0])).toEqual([
        { label: 'Name', current: 'Henry Green', previous: '' },
        { label: 'Company', current: 'Green Trustee LLC', previous: '' },
        { label: 'Address', current: '1 Main St\nSpringfield, IL, 62701\nUS', previous: '' },
        { label: 'Phone', current: '555-555-0001', previous: '' },
        { label: 'Email', current: 'henry@example.test', previous: '' },
        { label: 'Website', current: 'https://green.example.test', previous: '' },
      ]);
    });

    test.each([
      [
        'Company',
        { companyName: 'Gray Trustee LLC' },
        { label: 'Company', current: 'Gray Trustee LLC', previous: 'Green Trustee LLC' },
      ],
      [
        'Address',
        { address: { ...contactA.address, address1: '2 Oak Ave' } },
        {
          label: 'Address',
          current: '2 Oak Ave\nSpringfield, IL, 62701\nUS',
          previous: '1 Main St\nSpringfield, IL, 62701\nUS',
        },
      ],
      [
        'Phone',
        { phones: officePhone('555-555-0002', '7') },
        { label: 'Phone', current: '555-555-0002 x7', previous: '555-555-0001' },
      ],
      [
        'Email',
        { email: 'gray@example.test' },
        { label: 'Email', current: 'gray@example.test', previous: 'henry@example.test' },
      ],
      [
        'Website',
        { website: 'https://gray.example.test' },
        {
          label: 'Website',
          current: 'https://gray.example.test',
          previous: 'https://green.example.test',
        },
      ],
    ])('a %s change alone sends one digest showing that change', async (_label, change, item) => {
      const after = { ...contactA, ...change };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA, public: after })];
      historyByDayStart[DEC_7.start] = [contactRecord('t-1', at(DEC_7.start, 1), contactA, after)];

      await run();

      expect(sentChangeSets()).toHaveLength(1);
      expect(changedItems(sentChangeSets()[0])).toEqual([item]);
    });

    test.each([
      ['the same number is not a change', '555-555-0001', undefined],
      ['a new number shows the old one as previous', '555-555-0002', '555-555-0001'],
    ])(
      'when history goes from an untyped phone to an Office phone, %s',
      async (_label, number, previous) => {
        const { phones: _phones, ...contact } = contactA;
        const before = { ...contact, phone: { number: '555-555-0001' } };
        const after: PublicContactInformation = {
          ...contact,
          email: 'gray@example.test',
          phones: officePhone(number),
        };
        trustees = [MockData.getTrustee({ trusteeId: 't-1', public: after })];
        historyByDayStart[DEC_7.start] = [contactRecord('t-1', at(DEC_7.start, 1), before, after)];

        await run();

        expect(sentChangeSets()[0].digest!.publicContact).toContainEqual({
          label: 'Phone',
          current: number,
          ...(previous && { previous }),
        });
      },
    );

    describe('public Office and Fax numbers', () => {
      const fax: TypedPhoneNumber = { number: '555-555-0009', extension: '3', type: 'fax' };
      const withFax = { ...contactA, phones: [...contactA.phones!, fax] };
      const newFax: TypedPhoneNumber = { number: '555-555-0008', type: 'fax' };
      const withNewFax = { ...contactA, phones: [newFax, ...contactA.phones!] };

      function contactChanged(before: PublicContactSnapshot, after: PublicContactInformation) {
        trustees = [MockData.getTrustee({ trusteeId: 't-1', public: after })];
        historyByDayStart[DEC_7.start] = [contactRecord('t-1', at(DEC_7.start, 1), before, after)];
      }

      test.each([
        ['added', contactA, withFax, { label: 'Fax', current: '555-555-0009 x3', previous: '' }],
        [
          'changed',
          withFax,
          withNewFax,
          { label: 'Fax', current: '555-555-0008', previous: '555-555-0009 x3' },
        ],
        ['removed', withFax, contactA, { label: 'Fax', current: '', previous: '555-555-0009 x3' }],
      ])('a Fax number %s sends a digest showing that change', async (_d, before, after, item) => {
        context.featureFlags['trustee-public-office-fax'] = true;
        contactChanged(before, after);

        await run();

        expect(sentChangeSets()).toHaveLength(1);
        expect(changedItems(sentChangeSets()[0])).toEqual([item]);
      });

      test('are listed together, with an empty Fax when there is none', async () => {
        context.featureFlags['trustee-public-office-fax'] = true;
        contactChanged(contactA, { ...contactA, email: 'gray@example.test' });

        await run();

        expect(sentChangeSets()[0].digest!.publicContact.slice(3, 5)).toEqual([
          { label: 'Office Phone', current: '555-555-0001' },
          { label: 'Fax', current: '' },
        ]);
      });

      test('a Fax change is not emailed when the flag is off', async () => {
        contactChanged(withFax, withNewFax);

        await run();

        expect(sentChangeSets()).toEqual([]);
      });
    });

    test('contact items keep their order with Name first', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', name: 'Henry Green', public: contactA })];
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 1), contactA, {
          ...contactA,
          email: 'x@example.test',
        }),
      ];

      await run();

      expect(sentChangeSets()[0].digest!.publicContact.map((item) => item.label)).toEqual([
        'Name',
        'Company',
        'Address',
        'Phone',
        'Email',
        'Website',
      ]);
    });

    test("a contact item shows the day's last value as current and its value before the day's first change as previous", async () => {
      const phoneB = { ...contactA, phones: officePhone('555-555-000B') };
      const phoneC = { ...contactA, phones: officePhone('555-555-000C') };
      // Edited again after the day ended; that edit belongs to the next day's email.
      const savedNow = { ...contactA, phones: officePhone('555-555-000D') };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', public: savedNow })];
      // Out of order on purpose: the repository does not sort.
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 6), phoneB, phoneC),
        contactRecord('t-1', at(DEC_7.start, 1), contactA, phoneB),
      ];

      await run();

      expect(sentChangeSets()[0].digest!.publicContact).toContainEqual({
        label: 'Phone',
        current: '555-555-000C',
        previous: '555-555-0001',
      });
    });

    test('an added website has an empty previous value', async () => {
      const withoutWebsite = { ...contactA, website: undefined };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', public: contactA })];
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 1), withoutWebsite, contactA),
      ];

      await run();

      expect(changedItems(sentChangeSets()[0])).toEqual([
        { label: 'Website', current: contactA.website, previous: '' },
      ]);
    });

    test('a removed website has an empty current value', async () => {
      const withoutWebsite = { ...contactA, website: undefined };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', public: withoutWebsite })];
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 1), contactA, withoutWebsite),
      ];

      await run();

      expect(changedItems(sentChangeSets()[0])).toEqual([
        { label: 'Website', current: '', previous: contactA.website },
      ]);
    });

    test('contact and Zoom changes on the same day go in one digest showing both', async () => {
      const contactAfter = { ...contactA, email: 'gray@example.test' };
      const zoomAfter = { ...zoomA, meetingId: '222222222' };
      trustees = [
        MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomAfter, public: contactAfter }),
      ];
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 1), contactA, contactAfter),
        zoomRecord('t-1', at(DEC_7.start, 2), zoomA, zoomAfter),
      ];

      await run();

      expect(notifySpy).toHaveBeenCalledTimes(1);
      expect(changedItems(sentChangeSets()[0])).toEqual([
        { label: 'Email', current: 'gray@example.test', previous: contactA.email },
        { label: 'Meeting ID', current: '222222222', previous: zoomA.meetingId },
      ]);
    });

    test('a group with no history that day or since shows its live values and nothing as changed', async () => {
      const contactAfter = { ...contactA, email: 'gray@example.test' };
      trustees = [
        MockData.getTrustee({
          trusteeId: 't-1',
          name: 'Henry Green',
          zoomInfo: zoomA,
          public: contactAfter,
        }),
      ];
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 1), contactA, contactAfter),
      ];

      await run();

      const digest = sentChangeSets()[0].digest!;
      expect(digest.publicContact[0]).toEqual({ label: 'Name', current: 'Henry Green' });
      expect(digest.zoom).toEqual([
        { label: 'Link', current: zoomA.link },
        { label: 'Phone', current: zoomA.phone },
        { label: 'Meeting ID', current: zoomA.meetingId },
        { label: 'Passcode', current: zoomA.passcode },
        { label: 'Account Email', current: zoomA.accountEmail },
      ]);
    });

    test('a name, contact or Zoom item that cancels out sends nothing and logs why', async () => {
      const phoneChanged = { ...contactA, phones: officePhone('555-555-0002') };
      const zoomChanged = { ...zoomA, meetingId: 'B' };
      trustees = [
        MockData.getTrustee({
          trusteeId: 't-1',
          name: 'Henry Green',
          zoomInfo: zoomA,
          public: contactA,
        }),
      ];
      historyByDayStart[DEC_7.start] = [
        nameRecord('t-1', at(DEC_7.start, 1), 'Henry Green', 'Henry Gray'),
        contactRecord('t-1', at(DEC_7.start, 2), contactA, phoneChanged),
        zoomRecord('t-1', at(DEC_7.start, 3), zoomA, zoomChanged),
        nameRecord('t-1', at(DEC_7.start, 4), 'Henry Gray', 'Henry Green'),
        contactRecord('t-1', at(DEC_7.start, 5), phoneChanged, contactA),
        zoomRecord('t-1', at(DEC_7.start, 6), zoomChanged, zoomA),
      ];
      const infoSpy = vi.spyOn(context.logger, 'info');

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('cancel out'),
      );
      expect(state?.lastProcessedDay).toBe('2026-12-07');
    });

    test('a contact item that cancels out is not shown as changed beside a real Zoom change', async () => {
      const phoneChanged = { ...contactA, phones: officePhone('555-555-0002') };
      const zoomAfter = { ...zoomA, passcode: '9999999999' };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomAfter, public: contactA })];
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 1), contactA, phoneChanged),
        contactRecord('t-1', at(DEC_7.start, 2), phoneChanged, contactA),
        zoomRecord('t-1', at(DEC_7.start, 3), zoomA, zoomAfter),
      ];

      await run();

      expect(changedItems(sentChangeSets()[0])).toEqual([
        { label: 'Passcode', current: '9999999999', previous: zoomA.passcode },
      ]);
      expect(sentChangeSets()[0].digest!.publicContact).toContainEqual({
        label: 'Phone',
        current: '555-555-0001',
      });
    });
  });

  describe('end-of-day values for item groups with no change that day (CAMS-990 Slice 2)', () => {
    // Edits made after midnight Eastern, before the digest ran at 00:30.
    const AFTER_MIDNIGHT = at(DEC_7.end, 0.25);

    function item(changeSet: TrusteeChangeSet, label: string) {
      return [...changeSet.digest!.publicContact, ...changeSet.digest!.zoom].find(
        (digestItem) => digestItem.label === label,
      );
    }

    test('an unchanged public contact item shows its end-of-day value, not a later edit', async () => {
      const zoomAfter = { ...zoomA, meetingId: '222222222' };
      const laterContact = { ...contactA, email: 'later@example.test' };
      trustees = [
        MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomAfter, public: laterContact }),
      ];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 3), zoomA, zoomAfter)];
      historyByDayStart[DEC_7.end] = [contactRecord('t-1', AFTER_MIDNIGHT, contactA, laterContact)];

      await run();

      const listSpy = vi.mocked(MockMongoRepository.prototype.listDigestHistoryBetween);
      const laterCall = listSpy.mock.calls.findIndex(([start]) => start === DEC_7.end);
      expect(listSpy.mock.calls[laterCall][1] >= NOW.toISOString()).toBe(true);
      // Live data is read before the later history, so no edit falls between the two reads.
      const laterReadOrder = listSpy.mock.invocationCallOrder[laterCall];
      expect(
        vi.mocked(MockMongoRepository.prototype.findTrusteesByIds).mock.invocationCallOrder[0],
      ).toBeLessThan(laterReadOrder);
      expect(
        vi.mocked(MockMongoRepository.prototype.getAppointmentsByTrusteeIds).mock
          .invocationCallOrder[0],
      ).toBeLessThan(laterReadOrder);
      expect(item(sentChangeSets()[0], 'Email')).toEqual({
        label: 'Email',
        current: contactA.email,
      });
    });

    test('an unchanged Zoom item shows its end-of-day value, not a later edit', async () => {
      const contactAfter = {
        ...contactA,
        address: { ...contactA.address, address1: '2 Elm St' },
      };
      const laterZoom = { ...zoomA, link: 'https://zoom.us/j/9999999999' };
      trustees = [
        MockData.getTrustee({ trusteeId: 't-1', zoomInfo: laterZoom, public: contactAfter }),
      ];
      historyByDayStart[DEC_7.start] = [
        contactRecord('t-1', at(DEC_7.start, 3), contactA, contactAfter),
      ];
      historyByDayStart[DEC_7.end] = [zoomRecord('t-1', AFTER_MIDNIGHT, zoomA, laterZoom)];

      await run();

      expect(item(sentChangeSets()[0], 'Link')).toEqual({
        label: 'Link',
        current: zoomA.link,
      });
    });

    test('an unchanged name shows its end-of-day value, not a later rename', async () => {
      const zoomAfter = { ...zoomA, passcode: '2222222222' };
      trustees = [
        MockData.getTrustee({ trusteeId: 't-1', name: 'Henry Brown', zoomInfo: zoomAfter }),
      ];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 3), zoomA, zoomAfter)];
      historyByDayStart[DEC_7.end] = [
        nameRecord('t-1', AFTER_MIDNIGHT, 'Henry Green', 'Henry Brown'),
      ];

      await run();

      expect(item(sentChangeSets()[0], 'Name')).toEqual({ label: 'Name', current: 'Henry Green' });
    });

    test('with several later edits, the value the first one replaced is the end-of-day value', async () => {
      const zoomAfter = { ...zoomA, meetingId: '222222222' };
      trustees = [
        MockData.getTrustee({
          trusteeId: 't-1',
          zoomInfo: zoomAfter,
          public: { ...contactA, email: 'third@example.test' },
        }),
      ];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 3), zoomA, zoomAfter)];
      // Out of order on purpose: the repository does not sort.
      historyByDayStart[DEC_7.end] = [
        contactRecord(
          't-1',
          at(DEC_7.end, 0.4),
          { ...contactA, email: 'second@example.test' },
          { ...contactA, email: 'third@example.test' },
        ),
        contactRecord('t-1', AFTER_MIDNIGHT, contactA, {
          ...contactA,
          email: 'second@example.test',
        }),
      ];

      await run();

      expect(item(sentChangeSets()[0], 'Email')).toEqual({
        label: 'Email',
        current: contactA.email,
      });
    });

    test("when catching up, an earlier day's unchanged group shows the value before a later day's change", async () => {
      state = { documentType: 'DAILY_ZOOM_DIGEST_STATE', lastProcessedDay: '2026-12-05' };
      const zoomDec7 = { ...zoomA, meetingId: '777777777' };
      trustees = [
        MockData.getTrustee({
          trusteeId: 't-1',
          name: 'Henry Gray',
          zoomInfo: zoomDec7,
          public: contactA,
        }),
      ];
      historyByDayStart[DEC_6.start] = [
        nameRecord('t-1', at(DEC_6.start, 2), 'Henry Green', 'Henry Gray'),
      ];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 2), zoomA, zoomDec7)];

      await run();

      const [dec6, dec7] = sentChangeSets();
      expect(dec6.digest!.day).toBe('2026-12-06');
      expect(item(dec6, 'Meeting ID')).toEqual({ label: 'Meeting ID', current: zoomA.meetingId });
      expect(item(dec7, 'Meeting ID')).toEqual({
        label: 'Meeting ID',
        current: zoomDec7.meetingId,
        previous: zoomA.meetingId,
      });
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

    test("each trustee's email lists the offices, districts and chapters of that trustee's own active appointments", async () => {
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
        expect.objectContaining({
          offices: [{ office: 'Manhattan (Region 2)', district: 'Southern District of New York' }],
          chapters: ['7'],
        }),
      );
      expect(digests['t-2']).toEqual(
        expect.objectContaining({
          offices: [{ office: 'Wilmington (Region 3)', district: 'District of Delaware' }],
          chapters: ['13'],
        }),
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

    test('logs a division code with no office and lists its district with no office', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
      historyByDayStart[DEC_7.start] = [zoomRecord('t-1', at(DEC_7.start, 1), undefined, zoomA)];
      appointments = [appointment('t-1', '999'), appointment('t-1', '081')];
      const warnSpy = vi.spyOn(context.logger, 'warn');

      await run();

      expect(sentChangeSets()[0].digest?.offices).toEqual([
        { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
        { district: 'Southern District of New York' },
      ]);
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

    test('an appointment record updated with no appointment history that day sends nothing', async () => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
      appointments = [appointment('t-1', '081', { updatedOn: at(DEC_7.start, 1) })];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
      expect(state?.lastProcessedDay).toBe('2026-12-07');
    });
  });

  describe('who made the changes (CAMS-990 Slice 3)', () => {
    const priya = { id: 'u-1', name: 'Natarajan, Priya' };
    const marcus = { id: 'u-2', name: 'Bell, Marcus' };
    const by = <T extends TrusteeDigestHistory>(record: T, user: typeof priya): T => ({
      ...record,
      updatedBy: user,
    });

    test('names the person who changed the 341 meeting information', async () => {
      const zoomB = { ...zoomA, meetingId: 'B' };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomB })];
      historyByDayStart[DEC_7.start] = [
        by(zoomRecord('t-1', at(DEC_7.start, 1), zoomA, zoomB), priya),
      ];

      await run();

      expect(sentChangeSets()[0].digest).toEqual(
        expect.objectContaining({
          zoomChangedBy: ['Natarajan, Priya'],
          publicContactChangedBy: [],
        }),
      );
    });

    test('names each person who changed the name or public contact once, in order of first change', async () => {
      const contactB = { ...contactA, email: 'b@example.test' };
      const contactC = { ...contactB, website: 'https://c.example.test' };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', name: 'New Name', public: contactC })];
      historyByDayStart[DEC_7.start] = [
        by(contactRecord('t-1', at(DEC_7.start, 1), contactA, contactB), marcus),
        by(nameRecord('t-1', at(DEC_7.start, 2), 'Old Name', 'New Name'), priya),
        by(contactRecord('t-1', at(DEC_7.start, 3), contactB, contactC), {
          ...marcus,
          name: 'Renamed',
        }),
      ];

      await run();

      expect(sentChangeSets()[0].digest?.publicContactChangedBy).toEqual([
        'Bell, Marcus',
        'Natarajan, Priya',
      ]);
    });

    test('names no one for a section whose changes cancel out', async () => {
      const zoomB = { ...zoomA, meetingId: 'B' };
      const contactB = { ...contactA, email: 'b@example.test' };
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomB, public: contactA })];
      historyByDayStart[DEC_7.start] = [
        by(zoomRecord('t-1', at(DEC_7.start, 1), zoomA, zoomB), priya),
        by(contactRecord('t-1', at(DEC_7.start, 2), contactA, contactB), marcus),
        by(contactRecord('t-1', at(DEC_7.start, 3), contactB, contactA), marcus),
      ];

      await run();

      expect(sentChangeSets()[0].digest).toEqual(
        expect.objectContaining({
          zoomChangedBy: ['Natarajan, Priya'],
          publicContactChangedBy: [],
        }),
      );
    });
  });

  describe('appointment changes (CAMS-990 Slice 4)', () => {
    const priya = { id: 'u-1', name: 'Natarajan, Priya' };
    const marcus = { id: 'u-2', name: 'Bell, Marcus' };
    type Snapshot = NonNullable<TrusteeAppointmentHistory['after']>;

    function liveAppointment(id: string, override: Partial<TrusteeAppointment> = {}) {
      return MockData.getTrusteeAppointment({
        id,
        trusteeId: 't-1',
        chapter: '7',
        appointmentType: 'panel',
        courtId: '0208',
        courtName: 'Southern District of New York',
        divisionCode: '081',
        divisionCodes: ['081'],
        appointedDate: '2024-03-01',
        status: 'active',
        effectiveDate: '2024-03-01',
        ...override,
      });
    }

    function snapshot(appointment: TrusteeAppointment, override: Partial<Snapshot> = {}): Snapshot {
      return {
        chapter: appointment.chapter,
        appointmentType: appointment.appointmentType,
        courtId: appointment.courtId,
        divisionCode: appointment.divisionCode!,
        divisionCodes: appointment.divisionCodes,
        courtName: appointment.courtName,
        appointedDate: appointment.appointedDate,
        status: appointment.status,
        effectiveDate: appointment.effectiveDate,
        ...override,
      };
    }

    function appointmentRecord(
      appointmentId: string,
      updatedOn: string,
      before: Snapshot | undefined,
      after: Snapshot,
      updatedBy = priya,
    ): TrusteeAppointmentHistory {
      return {
        id: `appt-${appointmentId}-${updatedOn}`,
        trusteeId: 't-1',
        documentType: 'AUDIT_APPOINTMENT',
        appointmentId,
        updatedOn,
        updatedBy,
        before,
        after,
      };
    }

    beforeEach(() => {
      trustees = [MockData.getTrustee({ trusteeId: 't-1', zoomInfo: zoomA })];
    });

    function digest() {
      expect(sentChangeSets()).toHaveLength(1);
      return sentChangeSets()[0].digest!;
    }

    function item(block: { items: TrusteeDigestItem[] }, label: string) {
      return block.items.find((candidate) => candidate.label === label);
    }

    test('a resignation sends the email, shows the appointment with its previous values, and lists its office and chapter', async () => {
      const live = liveAppointment('a-1', {
        chapter: '11-subchapter-v',
        appointmentType: 'pool',
        status: 'resigned',
        effectiveDate: '2026-12-07',
      });
      const start = snapshot(live, { status: 'active', effectiveDate: '2024-03-01' });
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord('a-1', at(DEC_7.start, 3), start, snapshot(live)),
      ];

      await run();

      const sent = digest();
      expect(sent.chapters).toEqual(['11-subchapter-v']);
      expect(sent.offices).toEqual([
        { office: 'Manhattan (Region 2)', district: 'Southern District of New York' },
      ]);
      expect(sent.appointments).toHaveLength(1);
      expect(sent.appointments[0]).toEqual(
        expect.objectContaining({ changedBy: ['Natarajan, Priya'], added: false }),
      );
      expect(item(sent.appointments[0], 'Status')).toEqual({
        label: 'Status',
        current: 'Resigned',
        previous: 'Active',
      });
      expect(item(sent.appointments[0], 'Status Effective Date')).toEqual({
        label: 'Status Effective Date',
        current: '12/07/2026',
        previous: '03/01/2024',
      });
      expect(item(sent.appointments[0], 'Type')).toEqual({ label: 'Type', current: 'Pool' });
    });

    test.each([
      ['a chapter', { chapter: '13', appointmentType: 'standing' }, 'Chapter'],
      ['an appointment type', { appointmentType: 'off-panel' }, 'Type'],
      ['a divisions', { divisionCode: '087', divisionCodes: ['087'] }, 'Division(s)'],
    ] as const)('%s change sends the email', async (_name, change, label) => {
      const live = liveAppointment('a-1', change as Partial<TrusteeAppointment>);
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord(
          'a-1',
          at(DEC_7.start, 3),
          snapshot(liveAppointment('a-1')),
          snapshot(live),
        ),
      ];

      await run();

      expect(item(digest().appointments[0], label)?.previous).toBeDefined();
    });

    test('divisions listed in a different order are not a change', async () => {
      const start = liveAppointment('a-1', { divisionCodes: ['081', '087'] });
      const live = liveAppointment('a-1', { divisionCodes: ['087', '081'], status: 'resigned' });
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord('a-1', at(DEC_7.start, 3), snapshot(start), snapshot(live)),
      ];

      await run();

      const block = digest().appointments[0];
      expect(item(block, 'Status')?.previous).toBe('Active');
      expect(item(block, 'Division(s)')?.previous).toBeUndefined();
    });

    test('reordering the divisions alone sends nothing', async () => {
      const start = liveAppointment('a-1', { divisionCodes: ['081', '087'] });
      const live = liveAppointment('a-1', { divisionCodes: ['087', '081'] });
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord('a-1', at(DEC_7.start, 3), snapshot(start), snapshot(live)),
      ];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
    });

    test('an appointment added that day is shown as added, every item with an empty previous value', async () => {
      const live = liveAppointment('a-1');
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord('a-1', at(DEC_7.start, 3), undefined, snapshot(live), marcus),
      ];

      await run();

      const block = digest().appointments[0];
      expect(block.added).toBe(true);
      expect(block.changedBy).toEqual(['Bell, Marcus']);
      expect(block.items.every((candidate) => candidate.previous === '')).toBe(true);
    });

    test('a change to only the appointment dates sends nothing', async () => {
      const live = liveAppointment('a-1', {
        appointedDate: '2025-01-01',
        effectiveDate: '2025-01-01',
      });
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord(
          'a-1',
          at(DEC_7.start, 3),
          snapshot(liveAppointment('a-1')),
          snapshot(live),
        ),
      ];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
    });

    test('a type changed and changed back the same day sends nothing', async () => {
      const live = liveAppointment('a-1');
      const offPanel = snapshot(live, { appointmentType: 'off-panel' });
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord('a-1', at(DEC_7.start, 3), snapshot(live), offPanel),
        appointmentRecord('a-1', at(DEC_7.start, 4), offPanel, snapshot(live)),
      ];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
    });

    test('a change to an appointment inactive at the start and end of the day sends nothing', async () => {
      const live = liveAppointment('a-1', { status: 'resigned' });
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord(
          'a-1',
          at(DEC_7.start, 3),
          snapshot(live, { status: 'inactive' }),
          snapshot(live),
        ),
      ];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
    });

    test('an appointment added that day but not active is left out and sends nothing', async () => {
      const live = liveAppointment('a-1', { status: 'inactive' });
      appointments = [live];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord('a-1', at(DEC_7.start, 3), undefined, snapshot(live)),
      ];

      await run();

      expect(notifySpy).not.toHaveBeenCalled();
    });

    test('changed appointments come first, each editor named once in order of first change', async () => {
      const unchanged = liveAppointment('a-1', {
        divisionCode: '091',
        divisionCodes: ['091'],
        courtId: '0209',
      });
      const changed = liveAppointment('a-2', {
        divisionCode: '111',
        divisionCodes: ['111'],
        courtId: '0311',
        appointmentType: 'off-panel',
      });
      const mid = snapshot(changed, { appointmentType: 'case-by-case' });
      appointments = [unchanged, changed];
      historyByDayStart[DEC_7.start] = [
        appointmentRecord(
          'a-2',
          at(DEC_7.start, 3),
          snapshot(changed, { appointmentType: 'panel' }),
          mid,
          marcus,
        ),
        appointmentRecord('a-2', at(DEC_7.start, 4), mid, snapshot(changed), priya),
        appointmentRecord('a-2', at(DEC_7.start, 5), snapshot(changed), snapshot(changed), marcus),
      ];

      await run();

      const blocks = digest().appointments;
      expect(blocks.map((block) => block.divisions)).toEqual(['Delaware', 'Buffalo']);
      expect(blocks[0].changedBy).toEqual(['Bell, Marcus', 'Natarajan, Priya']);
      expect(blocks[1].changedBy).toEqual([]);
    });

    test('an appointment edited only after the day ended shows its end-of-day value, unchanged', async () => {
      const live = liveAppointment('a-1', { appointmentType: 'off-panel' });
      const createdLater = liveAppointment('a-2', { divisionCode: '111', divisionCodes: ['111'] });
      appointments = [live, createdLater];
      historyByDayStart[DEC_7.start] = [
        zoomRecord('t-1', at(DEC_7.start, 2), { ...zoomA, meetingId: 'B' }, zoomA),
      ];
      historyByDayStart['later'] = [
        appointmentRecord(
          'a-1',
          at(DEC_7.end, 0.25),
          snapshot(live, { appointmentType: 'panel' }),
          snapshot(live),
        ),
        appointmentRecord('a-2', at(DEC_7.end, 0.25), undefined, snapshot(createdLater)),
      ];

      await run();

      const blocks = digest().appointments;
      expect(blocks).toHaveLength(1);
      expect(item(blocks[0], 'Type')).toEqual({ label: 'Type', current: 'Panel' });
    });
  });
});
