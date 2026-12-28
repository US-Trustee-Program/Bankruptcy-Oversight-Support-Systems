import { vi, describe, test, expect, beforeEach } from 'vitest';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { ApplicationContext } from '../../adapters/types/basic';
import factory from '../../factory';
import { UstpOfficeDetails } from '@common/cams/offices';
import RegionDriver, {
  EARLIEST_SYNC_DATE,
  PAGE_STEP_COST_MS,
} from './trustee-appointment-region-driver';
import SyncTrusteeCaseAppointments from './sync-trustee-case-appointments';
import { AcmsCaseAppointmentRawRecord, TrusteeAppointmentRegionSyncState } from '../gateways.types';
import { TrusteeAppointmentSyncEvent } from '@common/cams/dataflow-events';
import { NotFoundError } from '../../common-errors/not-found-error';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import { GatewayTimeoutError } from '../../common-errors/gateway-timeout';

type ScenarioDistribution = Awaited<
  ReturnType<typeof SyncTrusteeCaseAppointments.processAppointments>
>['scenarioDistribution'];

/** A fully typed scenario distribution with every counter zero except parkedCount. */
function scenarioWith(parkedCount = 0): ScenarioDistribution {
  return {
    autoMatchCount: 0,
    autoMatchUncoveredCount: 0,
    noMatchCount: 0,
    multipleMatchCount: 0,
    reVerificationCount: 0,
    verificationBucketHitCount: 0,
    fingerprintHitCount: 0,
    fingerprintMissCount: 0,
    retryableCount: 0,
    pipelineSkippedCount: 0,
    unappointableChapterSkippedCount: 0,
    emptyDemographicsSkippedCount: 0,
    sentinelBogusNameSkippedCount: 0,
    unattributableBogusNameSkippedCount: 0,
    parkedCount,
  };
}

function makeEvent(caseId: string): TrusteeAppointmentSyncEvent {
  return {
    caseId,
    courtId: '0208',
    source: 'ACMS',
    sourceTrustee: { fullName: 'Jane Doe' },
    appointedDate: '2026-07-01',
  };
}

/** One raw CMMAP row for a given id/changeDate, with harmless defaults for every other field. */
function makeRawRow(id: number, changeDate: string, regionId = '02'): AcmsCaseAppointmentRawRecord {
  return {
    id,
    CASE_DIV: 81,
    CASE_YEAR: 26,
    CASE_NUMBER: id,
    GROUP_DESIGNATOR: 'NY',
    PROF_CODE: 63,
    APPT_DATE: 20260701,
    DISP_DATE: null,
    CASE_FILED_DATE: 20260601,
    CURR_CASE_CHAPT: '7',
    CLOSED_BY_COURT_DATE: null,
    REOPENED_DATE: null,
    REGION_CODE: regionId,
    CDB_UPDATE_DATE: Number(changeDate.replace(/-/g, '')),
    PROF_FIRST_NAME: 'Jane',
    PROF_LAST_NAME: 'Doe',
    PROF_MI: '',
    PROF_ADDRESS1: '',
    PROF_ADDRESS2: '',
    PROF_CITY: '',
    PROF_STATE: '',
    PROF_ZIP: 0,
    PROF_COMMERCIAL_PHONE_NBR: 0,
  };
}

describe('RegionDriver.runRegionDriver', () => {
  let context: ApplicationContext;
  let mockRegionStateRepo: {
    read: ReturnType<typeof vi.fn>;
    setField: ReturnType<typeof vi.fn>;
  };
  let getLatestCmmapChangeDateForRegion: ReturnType<typeof vi.fn>;
  let getCmmapAppointmentsRaw: ReturnType<typeof vi.fn>;
  let processAppointmentsSpy: ReturnType<typeof vi.spyOn>;

  function stateWith(
    region: TrusteeAppointmentRegionSyncState['region'],
  ): TrusteeAppointmentRegionSyncState {
    return { documentType: 'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', region };
  }

  /**
   * Cursor-respecting fixture: `rowsByDate` maps changeDate -> the single row on that date (if
   * any). Returns that row only on the FIRST call for that date (lastId 0/undefined); any later
   * call with lastId >= the row's own id returns empty, exactly like the real `m.id > @lastId`
   * cursor -- a mock that ignored lastId would loop forever, since AcmsTrusteeAppointmentSource
   * only stops paging a date once a call comes back empty.
   */
  function respectingCursor(rowsByDate: Record<string, AcmsCaseAppointmentRawRecord>) {
    return async (
      _context: unknown,
      lastId: number,
      _pageSize: number,
      _regionId: string,
      changeDate: string,
    ) => {
      const row = rowsByDate[changeDate];
      if (row && lastId < row.id) {
        return [row];
      }
      return [];
    };
  }

  /**
   * Bookmarks each named region (region 02 by default) at the same date, so a test starts its walk
   * the next day instead of at EARLIEST_SYNC_DATE.
   */
  function givenBookmarks(lastSyncDate: string, regionIds: string[] = ['02']) {
    mockRegionStateRepo.read.mockResolvedValue(
      stateWith(Object.fromEntries(regionIds.map((regionId) => [regionId, { lastSyncDate }]))),
    );
  }

  /**
   * Backs the state repo with a live region map, so a bookmark written by rewindBookmarks is the
   * one the next runRegionDriver reads.
   */
  function givenStoredRegionState(initial: TrusteeAppointmentRegionSyncState['region']) {
    let region = initial;
    mockRegionStateRepo.read.mockImplementation(async () => stateWith(region));
    mockRegionStateRepo.setField.mockImplementation(
      async (_type: string, path: string, lastSyncDate: string) => {
        const regionId = path.split('.')[1];
        region = { ...region, [regionId]: { ...region[regionId], lastSyncDate } };
      },
    );
  }

  /**
   * The [changeDate, match] of each ACMS page read, in call order. With firstPagesOnly, only the
   * first page of each date (lastId 0). Keeps the gateway's positional arguments in one place.
   */
  function acmsReads({ firstPagesOnly = false } = {}): [string, string][] {
    return getCmmapAppointmentsRaw.mock.calls
      .filter(([, lastId]) => !firstPagesOnly || lastId === 0)
      .map(([, , , , changeDate, match]) => [changeDate, match]);
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();

    mockRegionStateRepo = {
      read: vi.fn().mockResolvedValue(stateWith({})),
      setField: vi.fn().mockResolvedValue(undefined),
    };
    vi.spyOn(factory, 'getRuntimeStateRepository').mockReturnValue(
      mockRegionStateRepo as unknown as ReturnType<typeof factory.getRuntimeStateRepository>,
    );

    getLatestCmmapChangeDateForRegion = vi.fn().mockResolvedValue(undefined);
    getCmmapAppointmentsRaw = vi.fn().mockResolvedValue([]);
    vi.spyOn(factory, 'getAcmsGateway').mockReturnValue({
      getLatestCmmapChangeDateForRegion,
      getCmmapAppointmentsRaw,
    } as unknown as ReturnType<typeof factory.getAcmsGateway>);
    vi.spyOn(factory, 'getOfficesGateway').mockReturnValue({
      getOffices: vi.fn().mockResolvedValue([
        {
          officeCode: 'USTP_CAMS_Region_02',
          officeName: 'Region 2',
          idpGroupName: 'USTP CAMS Region 2',
          regionId: '02',
          regionName: 'Region 2',
          groups: [
            {
              groupDesignator: 'NY',
              divisions: [
                {
                  divisionCode: '081',
                  court: { courtId: '0208', courtName: 'SDNY' },
                  courtOffice: { courtOfficeCode: 'MAH', courtOfficeName: 'Manhattan' },
                },
              ],
            },
          ],
        },
      ]),
    } as unknown as ReturnType<typeof factory.getOfficesGateway>);

    processAppointmentsSpy = vi
      .spyOn(SyncTrusteeCaseAppointments, 'processAppointments')
      .mockResolvedValue({
        successCount: 0,
        dlqMessages: [],
        scenarioDistribution: scenarioWith(),
        retryableEvents: [],
      });
  });

  // An operator reload (start message runFrom): every region in scope re-reads from runFrom,
  // whatever its bookmark was, and keeps its configured source.
  describe('rewindBookmarks', () => {
    // Unconditional by design: a reload ignores the bookmarks, so one earlier than runFrom moves
    // forward too (PR #3549 review).
    test("sets each named region's bookmark to the day before runFrom, whatever the bookmark was", async () => {
      await RegionDriver.rewindBookmarks(context, {
        regions: ['02', '03'],
        runFrom: '2026-09-01',
      });

      expect(mockRegionStateRepo.setField.mock.calls).toEqual([
        ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2026-08-31'],
        ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.03.lastSyncDate', '2026-08-31'],
      ]);
      expect(mockRegionStateRepo.read).not.toHaveBeenCalled();
    });

    test('rewinds every CAMS region when no regions are named', async () => {
      const regionIds = await RegionDriver.rewindBookmarks(context, { runFrom: '2026-07-01' });

      expect(regionIds).toEqual(['02']);
      expect(mockRegionStateRepo.setField).toHaveBeenCalledWith(
        'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE',
        'region.02.lastSyncDate',
        '2026-06-30',
      );
    });
  });

  test('a region with no data at all is skipped with no bookmark write', async () => {
    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(result.processedRegions).toEqual(['02']);
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
    expect(processAppointmentsSpy).not.toHaveBeenCalled();
  });

  // CAMS-1007: the first date of a full walk reads every older change date, including 0, so an
  // open case's appointment is read whenever its row last changed.
  test("a region's first run starts at the earliest sync date, reads every older change date there, and withholds the newest date", async () => {
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2018-01-03');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({
        '2018-01-01': makeRawRow(1, '2018-01-01'),
        '2018-01-02': makeRawRow(2, '2018-01-02'),
        '2018-01-03': makeRawRow(3, '2018-01-03'),
      }),
    );

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(result.processedRegions).toEqual(['02']);
    expect(processAppointmentsSpy).toHaveBeenCalledTimes(3);
    expect(acmsReads({ firstPagesOnly: true })).toEqual([
      ['2018-01-01', 'ON_OR_BEFORE'],
      ['2018-01-02', 'ON'],
      ['2018-01-03', 'ON'],
    ]);
    expect(mockRegionStateRepo.setField.mock.calls).toEqual([
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2018-01-01'],
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2018-01-02'],
    ]);
  });

  test('a reload from the earliest sync date reads every older change date on its first date', async () => {
    givenStoredRegionState({ '02': { lastSyncDate: '2026-09-14' } });
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2018-01-02');

    await RegionDriver.rewindBookmarks(context, { regions: ['02'], runFrom: EARLIEST_SYNC_DATE });
    await RegionDriver.runRegionDriver(context, { regions: ['02'], runDate: '2026-09-20' });

    expect(acmsReads()).toEqual([
      [EARLIEST_SYNC_DATE, 'ON_OR_BEFORE'],
      ['2018-01-02', 'ON'],
    ]);
  });

  test('a reload from a later date reads only the changes on its first date', async () => {
    givenStoredRegionState({ '02': { lastSyncDate: '2026-09-14' } });
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2020-03-01');

    await RegionDriver.rewindBookmarks(context, { regions: ['02'], runFrom: '2020-03-01' });
    await RegionDriver.runRegionDriver(context, { regions: ['02'], runDate: '2026-09-20' });

    expect(acmsReads()).toEqual([['2020-03-01', 'ON']]);
  });

  // A second page of the floor date must still read the rows changed before it.
  test('a continuation on the earliest sync date keeps reading every older change date from its cursor', async () => {
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2018-01-02');

    await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
      resumeFrom: { regionId: '02', date: EARLIEST_SYNC_DATE, lastId: '1001', source: 'ACMS' },
    });

    expect(getCmmapAppointmentsRaw.mock.calls[0]).toEqual([
      context,
      1001,
      expect.any(Number),
      '02',
      EARLIEST_SYNC_DATE,
      'ON_OR_BEFORE',
    ]);
  });

  test('a region already bookmarked at the earliest sync date, whose every change is older, makes no reads', async () => {
    givenBookmarks(EARLIEST_SYNC_DATE);
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2016-05-10');

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(result.processedRegions).toEqual(['02']);
    expect(getCmmapAppointmentsRaw).not.toHaveBeenCalled();
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
  });

  // Rows whose newest change predates 2018-01-01 still belong to open cases, so the first date is
  // read even when it is later than the region's newest change date.
  test('reads the earliest sync date even when every change in the region is older', async () => {
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2016-05-10');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({ '2018-01-01': makeRawRow(1, '2016-05-10') }),
    );

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(result.processedRegions).toEqual(['02']);
    expect(acmsReads({ firstPagesOnly: true })).toEqual([[EARLIEST_SYNC_DATE, 'ON_OR_BEFORE']]);
    expect(processAppointmentsSpy).toHaveBeenCalledTimes(1);
    // The newest date the walk reached is never bookmarked.
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
  });

  test('the run date is never read, and the bookmark advances through every date before the newest one', async () => {
    mockRegionStateRepo.read.mockResolvedValue(stateWith({ '02': { lastSyncDate: '2026-07-01' } }));
    // The replica's newest date is the run date (07-05), which is never read; 07-02 has data and 07-03/07-04 are empty.
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-05');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({ '2026-07-02': makeRawRow(1, '2026-07-02') }),
    );

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(result.processedRegions).toEqual(['02']);
    // Only ever asked for dates strictly before the run date.
    for (const [changeDate] of acmsReads()) {
      expect(changeDate).not.toBe('2026-07-05');
    }
    // 07-02 (data) and 07-03 (empty) are complete; 07-04 is the newest walked date and stays unbookmarked.
    expect(mockRegionStateRepo.setField).toHaveBeenCalledTimes(2);
    expect(mockRegionStateRepo.setField).toHaveBeenLastCalledWith(
      'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE',
      'region.02.lastSyncDate',
      '2026-07-03',
    );
  });

  test('a dormant span of empty dates is bookmarked through, stopping before the newest date', async () => {
    mockRegionStateRepo.read.mockResolvedValue(stateWith({ '02': { lastSyncDate: '2026-07-01' } }));
    // Nothing between 07-02 and 07-07; 07-08 is the newest known date and must stay unbookmarked.
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-08');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({ '2026-07-08': makeRawRow(2, '2026-07-08') }),
    );

    await RegionDriver.runRegionDriver(context, { regions: ['02'], runDate: '2026-07-10' });

    // One bookmark write per empty day, 07-02 through 07-07.
    expect(mockRegionStateRepo.setField).toHaveBeenCalledTimes(6);
    expect(mockRegionStateRepo.setField).toHaveBeenLastCalledWith(
      'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE',
      'region.02.lastSyncDate',
      '2026-07-07',
    );
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalledWith(
      'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE',
      'region.02.lastSyncDate',
      '2026-07-08',
    );
  });

  test('a second invocation after a dormant span reads only the newest date, not the empty days', async () => {
    mockRegionStateRepo.read.mockResolvedValue(stateWith({ '02': { lastSyncDate: '2026-07-01' } }));
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-08');
    const options = { regions: ['02'], runDate: '2026-07-10' };

    await RegionDriver.runRegionDriver(context, options);
    const bookmarkAfterFirstRun = mockRegionStateRepo.setField.mock.lastCall?.[2];
    expect(bookmarkAfterFirstRun).toBe('2026-07-07');
    mockRegionStateRepo.read.mockResolvedValue(
      stateWith({ '02': { lastSyncDate: bookmarkAfterFirstRun } }),
    );
    getCmmapAppointmentsRaw.mockClear();

    await RegionDriver.runRegionDriver(context, options);

    const datesRead = new Set(acmsReads().map(([changeDate]) => changeDate));
    expect(datesRead).toEqual(new Set(['2026-07-08']));
  });

  test('only the named regions are processed; others are left untouched', async () => {
    // Region '03' has data and its own bookmark in state, but is never named in the request --
    // if the driver leaked state across regions, these would show it was touched anyway.
    mockRegionStateRepo.read.mockResolvedValue(
      stateWith({ '02': { lastSyncDate: '2026-06-30' }, '03': { lastSyncDate: '2026-07-01' } }),
    );
    getLatestCmmapChangeDateForRegion.mockImplementation(async (_context, regionId: string) =>
      regionId === '02' ? '2026-07-03' : '2026-07-10',
    );
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({ '2026-07-09': makeRawRow(1, '2026-07-09', '03') }),
    );

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(result.processedRegions).toEqual(['02']);
    expect(getLatestCmmapChangeDateForRegion).toHaveBeenCalledTimes(1);
    expect(getLatestCmmapChangeDateForRegion).toHaveBeenCalledWith(context, '02');
    expect(getCmmapAppointmentsRaw).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      '03',
      expect.anything(),
    );
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalledWith(
      'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE',
      'region.03.lastSyncDate',
      expect.anything(),
    );
  });

  test("each region's bookmark advances independently, without cross-contamination", async () => {
    givenBookmarks('2026-06-30', ['02', '03']);
    getLatestCmmapChangeDateForRegion.mockImplementation(async (_context, regionId: string) =>
      regionId === '02' ? '2026-07-03' : '2026-07-04',
    );
    const region02 = respectingCursor({ '2026-07-01': makeRawRow(1, '2026-07-01', '02') });
    const region03 = respectingCursor({ '2026-07-02': makeRawRow(1, '2026-07-02', '03') });
    getCmmapAppointmentsRaw.mockImplementation(async (...args) => {
      const regionId = args[3] as string;
      return regionId === '02'
        ? region02(...(args as Parameters<typeof region02>))
        : region03(...(args as Parameters<typeof region03>));
    });

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
    });

    expect(result.processedRegions).toEqual(['02', '03']);
    // Each region walks to the day before its own newest date: 02 to 07-02, 03 to 07-03.
    expect(mockRegionStateRepo.setField.mock.calls).toEqual([
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2026-07-01'],
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2026-07-02'],
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.03.lastSyncDate', '2026-07-01'],
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.03.lastSyncDate', '2026-07-02'],
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.03.lastSyncDate', '2026-07-03'],
    ]);
    expect(processAppointmentsSpy).toHaveBeenCalledTimes(2);
  });

  test('falls back to the earliest sync date when the region state document does not exist yet', async () => {
    mockRegionStateRepo.read.mockRejectedValue(new NotFoundError('TEST'));
    getLatestCmmapChangeDateForRegion.mockResolvedValue(EARLIEST_SYNC_DATE);

    await RegionDriver.runRegionDriver(context, { regions: ['02'], runDate: '2026-07-05' });

    expect(getCmmapAppointmentsRaw).toHaveBeenCalledWith(
      context,
      0,
      expect.any(Number),
      '02',
      EARLIEST_SYNC_DATE,
      'ON_OR_BEFORE',
    );
  });

  test('a read failure other than not-found propagates, and never walks from the earliest sync date', async () => {
    const readError = new Error('connection reset');
    mockRegionStateRepo.read.mockRejectedValue(readError);
    getLatestCmmapChangeDateForRegion.mockResolvedValue(EARLIEST_SYNC_DATE);

    await expect(
      RegionDriver.runRegionDriver(context, { regions: ['02'], runDate: '2026-07-05' }),
    ).rejects.toBe(readError);
    expect(getCmmapAppointmentsRaw).not.toHaveBeenCalled();
  });

  // The latest-date read runs with a 5-minute request timeout, so it gets the same budget check as
  // a page: started late, it could outlive the function host instead of returning a continuation.
  test('escapes before the latest-date read when the invocation budget is exhausted, returning a continuation', async () => {
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    getCmmapAppointmentsRaw.mockResolvedValue([]);

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
      startedAt: Date.now() - 1_000_000,
      safeThresholdMs: 1,
    });

    expect(result.continuation).toEqual({
      regions: ['02', '03'],
      runDate: '2026-07-05',
      resumeFrom: undefined,
      cause: 'invocation-budget',
    });
    expect(result.processedRegions).toEqual([]);
    expect(getLatestCmmapChangeDateForRegion).not.toHaveBeenCalled();
    expect(getCmmapAppointmentsRaw).not.toHaveBeenCalled();
  });

  test('a budget escape before the latest-date read keeps the incoming resume point', async () => {
    const resumeFrom = {
      regionId: '02',
      date: '2026-07-02',
      lastId: '1001',
      source: 'ACMS' as const,
    };

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
      resumeFrom,
      startedAt: Date.now() - 1_000_000,
      safeThresholdMs: 1,
    });

    expect(result.continuation?.resumeFrom).toEqual(resumeFrom);
    expect(getLatestCmmapChangeDateForRegion).not.toHaveBeenCalled();
  });

  test('does not start a page that could run past the invocation budget, even with time left', async () => {
    const fiveMinutesMs = 5 * 60 * 1000;
    const budgetMs = 56 * 60 * 1000;
    vi.spyOn(Date, 'now').mockReturnValue(budgetMs - fiveMinutesMs);
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
      startedAt: 0,
      safeThresholdMs: budgetMs,
    });

    expect(result.continuation?.cause).toEqual('invocation-budget');
    expect(getCmmapAppointmentsRaw).not.toHaveBeenCalled();
  });

  test('a later region that exhausts the budget continues with only the regions not yet finished', async () => {
    givenBookmarks('2026-06-30');
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-02');
    const region02 = respectingCursor({ '2026-07-01': makeRawRow(1, '2026-07-01') });
    getCmmapAppointmentsRaw.mockImplementation(async (...args) => {
      const rows = await region02(...(args as Parameters<typeof region02>));
      // Region '02''s last read (its newest date, 07-02, comes back empty) finishes it within
      // budget; the budget is spent by the time region '03' starts.
      if (args[4] === '2026-07-02') now = 5_000;
      return rows;
    });

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
      safeThresholdMs: PAGE_STEP_COST_MS + 1_000,
    });

    expect(result.processedRegions).toEqual(['02']);
    expect(result.continuation).toEqual({
      regions: ['03'],
      runDate: '2026-07-05',
      resumeFrom: undefined,
      cause: 'invocation-budget',
    });
    expect(acmsReads({ firstPagesOnly: true })).toEqual([
      ['2026-07-01', 'ON'],
      ['2026-07-02', 'ON'],
    ]);
    expect(mockRegionStateRepo.setField.mock.calls).toEqual([
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2026-07-01'],
    ]);
  });

  test('exhausting the budget after a page continues from that page cursor, not the start of the date', async () => {
    givenBookmarks('2026-06-30');
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    // Only the first page has a row (later calls get the beforeEach default, []), so a broken
    // budget check fails an assertion instead of paging forever.
    getCmmapAppointmentsRaw.mockImplementationOnce(async () => {
      now = 5_000;
      return [makeRawRow(1001, '2026-07-01')];
    });

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
      safeThresholdMs: PAGE_STEP_COST_MS + 1_000,
    });

    expect(processAppointmentsSpy).toHaveBeenCalledTimes(1);
    expect(result.processedRegions).toEqual([]);
    expect(result.continuation).toEqual({
      regions: ['02', '03'],
      runDate: '2026-07-05',
      resumeFrom: { regionId: '02', date: '2026-07-01', lastId: '1001', source: 'ACMS' },
      cause: 'invocation-budget',
    });
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
  });

  // A bookmarked date is never re-read, so its results must reach their queues before the
  // bookmark moves past it -- not only at the end of the invocation.
  test("hands each finished date's results to onDateComplete before advancing its bookmark", async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({
        '2026-07-01': makeRawRow(1, '2026-07-01'),
        '2026-07-02': makeRawRow(2, '2026-07-02'),
      }),
    );
    const dlqForDay1 = makeEvent('081-26-00001');
    const retryForDay2 = makeEvent('081-26-00002');
    processAppointmentsSpy
      .mockResolvedValueOnce({
        successCount: 0,
        dlqMessages: [dlqForDay1],
        scenarioDistribution: scenarioWith(),
        retryableEvents: [],
      })
      .mockResolvedValueOnce({
        successCount: 0,
        dlqMessages: [],
        scenarioDistribution: scenarioWith(),
        retryableEvents: [retryForDay2],
      });
    const order: unknown[] = [];
    const onDateComplete = vi.fn(async (results) => {
      order.push({ results });
    });
    mockRegionStateRepo.setField.mockImplementation(async (_type, _path, date) => {
      order.push({ bookmark: date });
    });

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
      onDateComplete,
    });

    expect(order).toEqual([
      { results: { dlqMessages: [dlqForDay1], retryableEvents: [] } },
      { bookmark: '2026-07-01' },
      { results: { dlqMessages: [], retryableEvents: [retryForDay2] } },
      { bookmark: '2026-07-02' },
      { results: { dlqMessages: [], retryableEvents: [] } },
    ]);
    // Already handed off, so not returned a second time.
    expect(result.dlqMessages).toEqual([]);
    expect(result.retryableEvents).toEqual([]);
  });

  test('a transient failure handing off results leaves the bookmark and resumes the whole date', async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({ '2026-07-01': makeRawRow(1001, '2026-07-01') }),
    );
    processAppointmentsSpy.mockResolvedValueOnce({
      successCount: 0,
      dlqMessages: [makeEvent('081-26-00001')],
      scenarioDistribution: scenarioWith(),
      retryableEvents: [makeEvent('081-26-00002')],
    });

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
      onDateComplete: vi.fn().mockRejectedValue(new TooManyRequestsError('TEST')),
    });

    expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
    expect(result.continuation).toEqual({
      regions: ['02', '03'],
      runDate: '2026-07-05',
      resumeFrom: { regionId: '02', date: '2026-07-01', lastId: undefined, source: 'ACMS' },
      cause: 'transient-error',
    });
    // The date is re-read from its start, which regenerates its results -- returning these too
    // would send them twice.
    expect(result.dlqMessages).toEqual([]);
    expect(result.retryableEvents).toEqual([]);
  });

  // A part-read date is resumed from its page cursor, so its pages already read are never read
  // again: their results come back on the result, not through onDateComplete.
  test("a stop part-way through a date returns that date's results, while finished dates were handed off", async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    getCmmapAppointmentsRaw.mockImplementation(
      async (_context, lastId: number, _size, _region, changeDate: string) => {
        if (changeDate === '2026-07-01' && lastId === 0) return [makeRawRow(1, '2026-07-01')];
        if (changeDate === '2026-07-02' && lastId === 0) return [makeRawRow(2, '2026-07-02')];
        if (changeDate === '2026-07-02') throw new Error('Timeout: query exceeded limit');
        return [];
      },
    );
    const finishedDlq = makeEvent('081-26-00001');
    const partialDlq = makeEvent('081-26-00002');
    processAppointmentsSpy
      .mockResolvedValueOnce({
        successCount: 0,
        dlqMessages: [finishedDlq],
        scenarioDistribution: scenarioWith(),
        retryableEvents: [],
      })
      .mockResolvedValueOnce({
        successCount: 0,
        dlqMessages: [partialDlq],
        scenarioDistribution: scenarioWith(),
        retryableEvents: [],
      });
    const onDateComplete = vi.fn().mockResolvedValue(undefined);

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
      onDateComplete,
    });

    expect(onDateComplete.mock.calls).toEqual([
      [{ dlqMessages: [finishedDlq], retryableEvents: [] }],
    ]);
    expect(result.dlqMessages).toEqual([partialDlq]);
    expect(result.continuation).toEqual({
      regions: ['02'],
      runDate: '2026-07-05',
      resumeFrom: { regionId: '02', date: '2026-07-02', lastId: '2', source: 'ACMS' },
      cause: 'transient-error',
    });
  });

  test('a timeout on a later page stops with a timeout continuation at that cursor and keeps earlier results', async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    const earlierDlq = makeEvent('081-26-00009');
    processAppointmentsSpy.mockResolvedValueOnce({
      successCount: 0,
      dlqMessages: [earlierDlq],
      scenarioDistribution: scenarioWith(),
      retryableEvents: [],
    });
    getCmmapAppointmentsRaw.mockImplementation(async (_context, lastId: number) => {
      if (lastId === 0) return [makeRawRow(1001, '2026-07-01')];
      throw new Error('Timeout: query exceeded limit');
    });

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
    });

    expect(result.dlqMessages).toEqual([earlierDlq]);
    expect(result.processedRegions).toEqual([]);
    expect(result.continuation).toEqual({
      regions: ['02', '03'],
      runDate: '2026-07-05',
      resumeFrom: { regionId: '02', date: '2026-07-01', lastId: '1001', source: 'ACMS' },
      cause: 'transient-error',
    });
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
  });

  test('a 429 on the bookmark write stops at the next date, keeping the results of the date just completed', async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({ '2026-07-01': makeRawRow(1001, '2026-07-01') }),
    );
    const completedDlq = makeEvent('081-26-00008');
    processAppointmentsSpy.mockResolvedValueOnce({
      successCount: 0,
      dlqMessages: [completedDlq],
      scenarioDistribution: scenarioWith(1),
      retryableEvents: [],
    });
    mockRegionStateRepo.setField.mockRejectedValueOnce(new TooManyRequestsError('TEST'));

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
    });

    expect(result.dlqMessages).toEqual([completedDlq]);
    expect(result.parkedCount).toBe(1);
    expect(result.continuation).toEqual({
      regions: ['02', '03'],
      runDate: '2026-07-05',
      resumeFrom: { regionId: '02', date: '2026-07-02', lastId: undefined, source: 'ACMS' },
      cause: 'transient-error',
    });
  });

  test('a 429 on the region-state read stops before any region with the original resume point', async () => {
    mockRegionStateRepo.read.mockRejectedValue(new TooManyRequestsError('TEST'));
    const resumeFrom = { regionId: '03', date: '2026-07-02', lastId: '1001' };

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
      resumeFrom,
    });

    expect(getLatestCmmapChangeDateForRegion).not.toHaveBeenCalled();
    expect(result.continuation).toEqual({
      regions: ['02', '03'],
      runDate: '2026-07-05',
      resumeFrom,
      cause: 'transient-error',
    });
  });

  test('a timeout on the latest-date read stops at that region with no resume point, leaving its bookmark untouched', async () => {
    getLatestCmmapChangeDateForRegion.mockRejectedValue(new Error('Timeout: query exceeded limit'));

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02', '03'],
      runDate: '2026-07-05',
    });

    expect(result.continuation).toEqual({
      regions: ['02', '03'],
      runDate: '2026-07-05',
      cause: 'transient-error',
    });
    expect(getCmmapAppointmentsRaw).not.toHaveBeenCalled();
    expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
  });

  test('a non-timeout ACMS error propagates without a continuation', async () => {
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-01');
    getCmmapAppointmentsRaw.mockRejectedValue(new Error('Connection refused by host'));

    await expect(
      RegionDriver.runRegionDriver(context, { regions: ['02'], runDate: '2026-07-05' }),
    ).rejects.toThrow('Connection refused by host');
  });

  test('resumes exactly at the given date and cursor instead of recomputing from the bookmark', async () => {
    mockRegionStateRepo.read.mockResolvedValue(stateWith({ '02': { lastSyncDate: '2026-07-01' } }));
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-02');
    getCmmapAppointmentsRaw.mockResolvedValue([]);

    await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
      resumeFrom: { regionId: '02', date: '2026-07-02', lastId: '1001', source: 'ACMS' },
    });

    // Resumes at the given date/lastId -- NOT bookmark+1 (which would also be 07-02 here
    // coincidentally, so the cursor is the real proof: lastId 1001 is passed through).
    expect(getCmmapAppointmentsRaw).toHaveBeenCalledWith(
      context,
      1001,
      expect.any(Number),
      '02',
      '2026-07-02',
      'ON',
    );
  });

  test('accumulates dlqMessages, retryableEvents and parkedCount across dates', async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-02');
    const firstEvent = makeEvent('081-26-00001');
    const secondEvent = makeEvent('081-26-00002');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({
        '2026-07-01': makeRawRow(1, '2026-07-01'),
        '2026-07-02': makeRawRow(2, '2026-07-02'),
      }),
    );
    processAppointmentsSpy
      .mockResolvedValueOnce({
        successCount: 0,
        dlqMessages: [firstEvent],
        scenarioDistribution: scenarioWith(2),
        retryableEvents: [firstEvent],
      })
      .mockResolvedValueOnce({
        successCount: 0,
        dlqMessages: [secondEvent],
        scenarioDistribution: scenarioWith(3),
        retryableEvents: [secondEvent],
      });

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(acmsReads({ firstPagesOnly: true })).toEqual([
      ['2026-07-01', 'ON'],
      ['2026-07-02', 'ON'],
    ]);
    expect(processAppointmentsSpy).toHaveBeenCalledTimes(2);
    expect(result.dlqMessages).toEqual([firstEvent, secondEvent]);
    expect(result.retryableEvents).toEqual([firstEvent, secondEvent]);
    expect(result.parkedCount).toBe(5);
  });

  test('routes a row that cannot be converted to a DLQ entry naming the row, while its sibling still processes', async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-01');
    const badRow = { ...makeRawRow(1, '2026-07-01'), CASE_DIV: 999 };
    const goodRow = makeRawRow(2, '2026-07-01');
    getCmmapAppointmentsRaw.mockImplementation(async (_context, lastId: number) =>
      lastId === 0 ? [badRow, goodRow] : [],
    );

    const result = await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(processAppointmentsSpy).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ caseId: '081-26-00002' }),
    ]);
    expect(result.dlqMessages).toEqual([
      expect.objectContaining({
        type: 'QUEUE_ERROR',
        module: RegionDriver.MODULE_NAME,
        error: expect.objectContaining({
          message: expect.stringContaining(
            'ACMS row 1 (case 999-26-00001, region 02, change date 2026-07-01)',
          ),
        }),
      }),
    ]);
  });

  test('a date whose only row failed still advances the bookmark past it', async () => {
    givenBookmarks('2026-06-30');
    getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-07-03');
    getCmmapAppointmentsRaw.mockImplementation(
      respectingCursor({
        '2026-07-01': { ...makeRawRow(1, '2026-07-01'), CASE_DIV: 999 },
        '2026-07-02': makeRawRow(2, '2026-07-02'),
      }),
    );

    await RegionDriver.runRegionDriver(context, {
      regions: ['02'],
      runDate: '2026-07-05',
    });

    expect(mockRegionStateRepo.setField.mock.calls).toEqual([
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2026-07-01'],
      ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.02.lastSyncDate', '2026-07-02'],
    ]);
  });

  describe('a region switched to DXTR', () => {
    const DXTR_SOURCE = {
      system: 'DXTR' as const,
      updatedOn: '2026-09-10T00:00:00.000Z',
      updatedBy: { id: 'su-1', name: 'Super User' },
    };
    let getLatestTrusteeAppointmentTxDateForRegion: ReturnType<typeof vi.fn>;
    let getTrusteeAppointmentEventsForRegionDate: ReturnType<typeof vi.fn>;

    /**
     * Cursor-respecting fixture: one DXTR event per date, returned only on the first page
     * (afterTxId '0') with that date's lastTxId; any later page is empty, like TX_ID > @afterTxId.
     */
    function dxtrPages(
      pagesByDate: Record<string, { event: TrusteeAppointmentSyncEvent; lastTxId: string }>,
    ) {
      return async (_context: unknown, request: { txDate: string; afterTxId: string }) => {
        const page = pagesByDate[request.txDate];
        return page && request.afterTxId === '0'
          ? { events: [page.event], lastTxId: page.lastTxId }
          : { events: [] };
      };
    }

    function dxtrEvent(caseId: string): TrusteeAppointmentSyncEvent {
      return { ...makeEvent(caseId), source: 'DXTR' };
    }

    beforeEach(() => {
      getLatestTrusteeAppointmentTxDateForRegion = vi.fn().mockResolvedValue(undefined);
      getTrusteeAppointmentEventsForRegionDate = vi.fn().mockResolvedValue({ events: [] });
      vi.spyOn(factory, 'getCasesGateway').mockReturnValue({
        getLatestTrusteeAppointmentTxDateForRegion,
        getTrusteeAppointmentEventsForRegionDate,
      } as unknown as ReturnType<typeof factory.getCasesGateway>);
    });

    // A reload (start message runFrom) moves only the bookmark; the region keeps its source.
    test('after rewindBookmarks, is read from DXTR starting at runFrom', async () => {
      let region: TrusteeAppointmentRegionSyncState['region'] = {
        '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE },
      };
      mockRegionStateRepo.read.mockImplementation(async () => stateWith(region));
      mockRegionStateRepo.setField.mockImplementation(
        async (_type: string, _path: string, lastSyncDate: string) => {
          region = { '01': { ...region['01'], lastSyncDate } };
        },
      );
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-07-03');

      await RegionDriver.rewindBookmarks(context, { regions: ['01'], runFrom: '2026-07-01' });
      await RegionDriver.runRegionDriver(context, { regions: ['01'], runDate: '2026-09-20' });

      expect(region['01'].source).toEqual(DXTR_SOURCE);
      expect(getTrusteeAppointmentEventsForRegionDate.mock.calls[0][1]).toMatchObject({
        txDate: '2026-07-01',
      });
      expect(getCmmapAppointmentsRaw).not.toHaveBeenCalled();
    });

    test('is read from DXTR while a region with no source record is read from ACMS in the same run', async () => {
      mockRegionStateRepo.read.mockResolvedValue(
        stateWith({
          '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE },
          '02': { lastSyncDate: '2026-09-14' },
        }),
      );
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-09-16');
      getTrusteeAppointmentEventsForRegionDate.mockImplementation(
        dxtrPages({ '2026-09-15': { event: dxtrEvent('081-26-00001'), lastTxId: '5001' } }),
      );
      getLatestCmmapChangeDateForRegion.mockResolvedValue('2026-09-16');
      getCmmapAppointmentsRaw.mockImplementation(
        respectingCursor({ '2026-09-15': makeRawRow(7, '2026-09-15') }),
      );

      await RegionDriver.runRegionDriver(context, {
        regions: ['01', '02'],
        runDate: '2026-09-20',
      });

      // Each source is asked about exactly one region, and each region's events carry its source.
      expect(getLatestTrusteeAppointmentTxDateForRegion.mock.calls).toEqual([[context, '01']]);
      expect(getLatestCmmapChangeDateForRegion.mock.calls).toEqual([[context, '02']]);
      expect(processAppointmentsSpy).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({ caseId: '081-26-00001', source: 'DXTR' }),
      ]);
      expect(processAppointmentsSpy).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({ caseId: '081-26-00007', source: 'ACMS' }),
      ]);
    });

    test('pages each DXTR date by transaction-id cursor and still withholds the newest date from the bookmark', async () => {
      mockRegionStateRepo.read.mockResolvedValue(
        stateWith({ '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE } }),
      );
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-09-16');
      getTrusteeAppointmentEventsForRegionDate.mockImplementation(
        dxtrPages({
          '2026-09-15': { event: dxtrEvent('081-26-00001'), lastTxId: '5001' },
          '2026-09-16': { event: dxtrEvent('081-26-00002'), lastTxId: '6001' },
        }),
      );

      await RegionDriver.runRegionDriver(context, { regions: ['01'], runDate: '2026-09-20' });

      const reads = getTrusteeAppointmentEventsForRegionDate.mock.calls.map(([, request]) => [
        request.txDate,
        request.afterTxId,
      ]);
      expect(reads).toEqual([
        ['2026-09-15', '0'],
        ['2026-09-15', '5001'],
        ['2026-09-16', '0'],
        ['2026-09-16', '6001'],
      ]);
      expect(mockRegionStateRepo.setField.mock.calls).toEqual([
        ['TRUSTEE_APPOINTMENT_REGION_SYNC_STATE', 'region.01.lastSyncDate', '2026-09-15'],
      ]);
    });

    test('switched before its first run, starts at the earliest sync date and reads every older TX_DATE there', async () => {
      mockRegionStateRepo.read.mockResolvedValue(stateWith({ '01': { source: DXTR_SOURCE } }));
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2018-01-02');

      await RegionDriver.runRegionDriver(context, { regions: ['01'], runDate: '2026-07-05' });

      const reads = getTrusteeAppointmentEventsForRegionDate.mock.calls.map(([, request]) => [
        request.txDate,
        request.match,
      ]);
      expect(reads).toEqual([
        [EARLIEST_SYNC_DATE, 'ON_OR_BEFORE'],
        ['2018-01-02', 'ON'],
      ]);
      expect(mockRegionStateRepo.setField).toHaveBeenCalledWith(
        'TRUSTEE_APPOINTMENT_REGION_SYNC_STATE',
        'region.01.lastSyncDate',
        EARLIEST_SYNC_DATE,
      );
    });

    test('logs which source each region is read from', async () => {
      mockRegionStateRepo.read.mockResolvedValue(stateWith({ '01': { source: DXTR_SOURCE } }));
      const infoSpy = vi.spyOn(context.logger, 'info');

      await RegionDriver.runRegionDriver(context, { regions: ['01', '02'], runDate: '2026-09-20' });

      expect(infoSpy).toHaveBeenCalledWith(
        RegionDriver.MODULE_NAME,
        'Reading region from source',
        expect.objectContaining({ regionId: '01', source: 'DXTR' }),
      );
      expect(infoSpy).toHaveBeenCalledWith(
        RegionDriver.MODULE_NAME,
        'Reading region from source',
        expect.objectContaining({ regionId: '02', source: 'ACMS' }),
      );
    });

    test('warns when a continuation carries a cursor from a different source than the region reads now', async () => {
      mockRegionStateRepo.read.mockResolvedValue(
        stateWith({ '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE } }),
      );
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-09-16');
      const warnSpy = vi.spyOn(context.logger, 'warn');

      await RegionDriver.runRegionDriver(context, {
        regions: ['01'],
        runDate: '2026-09-20',
        resumeFrom: { regionId: '01', date: '2026-09-15', lastId: '987654', source: 'ACMS' },
      });

      expect(warnSpy).toHaveBeenCalledWith(
        RegionDriver.MODULE_NAME,
        'Continuation cursor came from a different source; restarting the date',
        expect.objectContaining({ regionId: '01', source: 'DXTR', resumeSource: 'ACMS' }),
      );
    });

    test('does not warn when the continuation cursor came from the same source', async () => {
      mockRegionStateRepo.read.mockResolvedValue(
        stateWith({ '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE } }),
      );
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-09-16');
      const warnSpy = vi.spyOn(context.logger, 'warn');

      await RegionDriver.runRegionDriver(context, {
        regions: ['01'],
        runDate: '2026-09-20',
        resumeFrom: { regionId: '01', date: '2026-09-15', lastId: '5001', source: 'DXTR' },
      });

      expect(warnSpy).not.toHaveBeenCalled();
    });

    // A region can be switched while a continuation is queued. An ACMS lastId (a CMMAP id) means
    // nothing as a DXTR TX_ID, so a cursor from another source restarts the date from the top.
    test.each([
      { name: 'an ACMS cursor', resumeSource: { source: 'ACMS' as const } },
      { name: 'a cursor with no recorded source', resumeSource: {} },
    ])(
      'a continuation carrying $name re-reads the date from the start once the region reads from DXTR',
      async ({ resumeSource }) => {
        mockRegionStateRepo.read.mockResolvedValue(
          stateWith({ '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE } }),
        );
        getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-09-16');

        await RegionDriver.runRegionDriver(context, {
          regions: ['01'],
          runDate: '2026-09-20',
          resumeFrom: { regionId: '01', date: '2026-09-15', lastId: '987654', ...resumeSource },
        });

        expect(getTrusteeAppointmentEventsForRegionDate.mock.calls[0][1]).toEqual(
          expect.objectContaining({ txDate: '2026-09-15', afterTxId: '0' }),
        );
      },
    );

    test('a continuation carrying a DXTR cursor resumes DXTR at that cursor', async () => {
      mockRegionStateRepo.read.mockResolvedValue(
        stateWith({ '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE } }),
      );
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-09-16');

      await RegionDriver.runRegionDriver(context, {
        regions: ['01'],
        runDate: '2026-09-20',
        resumeFrom: { regionId: '01', date: '2026-09-15', lastId: '5001', source: 'DXTR' },
      });

      expect(getTrusteeAppointmentEventsForRegionDate.mock.calls[0][1]).toEqual(
        expect.objectContaining({ txDate: '2026-09-15', afterTxId: '5001' }),
      );
    });

    test('a DXTR timeout on a later page stops with a transient-error continuation at that page cursor', async () => {
      mockRegionStateRepo.read.mockResolvedValue(
        stateWith({ '01': { lastSyncDate: '2026-09-14', source: DXTR_SOURCE } }),
      );
      getLatestTrusteeAppointmentTxDateForRegion.mockResolvedValue('2026-09-16');
      getTrusteeAppointmentEventsForRegionDate
        .mockResolvedValueOnce({ events: [dxtrEvent('081-26-00001')], lastTxId: '5001' })
        .mockRejectedValueOnce(
          new GatewayTimeoutError('CASES-DXTR-GATEWAY', { message: 'Timeout: request failed' }),
        );

      const result = await RegionDriver.runRegionDriver(context, {
        regions: ['01'],
        runDate: '2026-09-20',
      });

      expect(result.continuation).toEqual({
        regions: ['01'],
        runDate: '2026-09-20',
        resumeFrom: { regionId: '01', date: '2026-09-15', lastId: '5001', source: 'DXTR' },
        cause: 'transient-error',
      });
      expect(mockRegionStateRepo.setField).not.toHaveBeenCalled();
    });
  });
});

describe('RegionDriver.getAllRegionIds', () => {
  let context: ApplicationContext;

  function makeOffice(regionId: string): UstpOfficeDetails {
    return {
      officeCode: `OFFICE-${regionId}`,
      officeName: `Office ${regionId}`,
      idpGroupName: `Office ${regionId}`,
      regionId,
      regionName: `Region ${regionId}`,
      groups: [],
    };
  }

  function mockOffices(offices: UstpOfficeDetails[]) {
    vi.spyOn(factory, 'getOfficesGateway').mockReturnValue({
      getOffices: vi.fn().mockResolvedValue(offices),
    } as unknown as ReturnType<typeof factory.getOfficesGateway>);
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
  });

  test('dedupes offices into distinct region ids', async () => {
    mockOffices([makeOffice('02'), makeOffice('02'), makeOffice('03')]);

    const regionIds = await RegionDriver.getAllRegionIds(context);

    expect([...regionIds].sort()).toEqual(['02', '03']);
  });

  // UstpOfficeDetails.regionId comes back un-padded from the DXTR offices gateway
  // (parseInt(flatOffice.regionId).toString() turns "02" into "2") -- getAllRegionIds must
  // re-pad it so it matches the zero-padded bookmark keys (region.02.lastSyncDate) the rest
  // of this driver reads and writes.
  test('zero-pads an un-padded region id from the offices gateway', async () => {
    mockOffices([makeOffice('2')]);

    const regionIds = await RegionDriver.getAllRegionIds(context);

    expect(regionIds).toEqual(['02']);
  });

  test('returns an empty array when CAMS office data has no offices', async () => {
    mockOffices([]);

    const regionIds = await RegionDriver.getAllRegionIds(context);

    expect(regionIds).toEqual([]);
  });

  test('propagates a getOffices failure rather than swallowing it', async () => {
    const gatewayError = new Error('DXTR connection failed');
    vi.spyOn(factory, 'getOfficesGateway').mockReturnValue({
      getOffices: vi.fn().mockRejectedValue(gatewayError),
    } as unknown as ReturnType<typeof factory.getOfficesGateway>);

    await expect(RegionDriver.getAllRegionIds(context)).rejects.toThrow(gatewayError);
  });
});
