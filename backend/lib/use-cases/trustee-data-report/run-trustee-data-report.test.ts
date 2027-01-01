import { vi } from 'vitest';
import MockData from '@common/cams/test-utilities/mock-data';
import { Trustee, TrusteeHistory } from '@common/cams/trustees';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import {
  TrusteeDataDifference,
  TrusteeDataReportRun,
  StoredTrusteeDataReportSummary,
  TrusteeDataReportSummary,
} from '@common/cams/trustee-data-report';
import factory from '../../factory';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { MockAtsGateway, mockAtsTrusteeRecord } from '../../adapters/gateways/ats/ats.mock.gateway';
import { transformTrusteeRecord } from '../../adapters/gateways/ats/cleansing/ats-mappings';
import { NotFoundError } from '../../common-errors/not-found-error';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import { TrusteeAppointment, TrusteeAppointmentInput } from '@common/cams/trustee-appointments';
import {
  AtsAppointmentRecord,
  FailedAppointment,
  TrusteeAppointmentsResult,
} from '../../adapters/types/ats.types';
import { OfficesGateway } from '../offices/offices.types';
import {
  RuntimeStateRepository,
  TrusteeDataReportRepository,
  TrusteeDataReportRunState,
  TrusteeNotificationLogGateway,
} from '../gateways.types';
import RunTrusteeDataReport from './run-trustee-data-report';
import { PER_TRUSTEE_LOGGING_BEGAN } from './email-outcomes';

class InMemoryReportRepository implements TrusteeDataReportRepository {
  runs = new Map<string, TrusteeDataReportRun>();
  rows: (TrusteeDataDifference & { runId: string; pageKey: string })[] = [];
  pages: { runId: string; pageKey: string; summary: StoredTrusteeDataReportSummary }[] = [];

  async upsertRun(run: TrusteeDataReportRun) {
    this.runs.set(run.runId, structuredClone(run));
  }
  async readRun(runId: string) {
    return this.runs.get(runId) ?? null;
  }
  async readLatestCompletedRun() {
    return this.latestWithStatus('completed');
  }
  async readLatestFailedRun() {
    return this.latestWithStatus('failed');
  }
  async listCompletedRunIds() {
    return [...this.runs.values()].filter((run) => run.status === 'completed').map((r) => r.runId);
  }
  private latestWithStatus(status: TrusteeDataReportRun['status']) {
    const runs = [...this.runs.values()].filter((run) => run.status === status);
    runs.sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''));
    return runs[0] ?? null;
  }
  async replacePageResults(
    runId: string,
    pageKey: string,
    differences: TrusteeDataDifference[],
    summary: TrusteeDataReportSummary,
  ) {
    const otherPage = (doc: { runId: string; pageKey: string }) =>
      doc.runId !== runId || doc.pageKey !== pageKey;
    this.rows = [
      ...this.rows.filter(otherPage),
      ...differences.map((difference) => ({ ...difference, runId, pageKey })),
    ];
    this.pages = [...this.pages.filter(otherPage), { runId, pageKey, summary }];
  }
  async readDifferences(): Promise<{ rows: TrusteeDataDifference[]; totalCount: number }> {
    throw new Error('Not used by the dataflow.');
  }
  async readPageSummaries(runId: string) {
    return this.pages.filter((page) => page.runId === runId).map((page) => page.summary);
  }
  async deleteRunResults(runId: string) {
    this.rows = this.rows.filter((row) => row.runId !== runId);
    this.pages = this.pages.filter((page) => page.runId !== runId);
  }
  async deleteRun(runId: string) {
    this.runs.delete(runId);
    await this.deleteRunResults(runId);
  }
  /** Test setup: rows of an earlier run. */
  seedRows(runId: string, differences: TrusteeDataDifference[]) {
    this.rows.push(...differences.map((difference) => ({ ...difference, runId, pageKey: 'seed' })));
  }
  rowsFor(runId: string) {
    return this.rows.filter((row) => row.runId === runId);
  }
  release() {}
}

class InMemoryLockRepository {
  docs = new Map<string, TrusteeDataReportRunState>();

  async read(documentType: string) {
    const doc = this.docs.get(documentType);
    if (!doc) throw new NotFoundError('TEST');
    return doc;
  }
  async upsert(doc: TrusteeDataReportRunState) {
    this.docs.set(doc.documentType, doc);
    return doc;
  }
  async delete(documentType: string) {
    this.docs.delete(documentType);
  }
  holder() {
    return this.docs.get('TRUSTEE_DATA_REPORT_RUN')?.runId;
  }
}

/** A CAMS trustee exactly as the migration built it from a mock TOD record. */
function migrated(todId: number, override: Partial<Trustee> = {}): Trustee {
  const input = transformTrusteeRecord(mockAtsTrusteeRecord(todId));
  return MockData.getTrustee({
    firstName: input.firstName,
    middleName: input.middleName,
    lastName: input.lastName,
    name: input.name,
    public: input.public,
    internal: input.internal,
    legacy: { truIds: [String(todId)] },
    ...override,
  });
}

const RUN_ID = 'run-new';

/** A clean TOD appointment in the Southern District of New York (mock divisions 081, 084, 087). */
function todAppointment(override: Partial<TrusteeAppointmentInput> = {}): TrusteeAppointmentInput {
  return {
    chapter: '7',
    appointmentType: 'panel',
    courtId: '0208',
    courtName: 'Southern District of New York',
    appointedDate: '2015-03-01',
    status: 'active',
    effectiveDate: '2015-03-01',
    ...override,
  };
}

/** A CAMS appointment as the migration created it: every division of its district. */
function camsAppointment(
  trustee: Trustee,
  from: TrusteeAppointmentInput,
  override: Partial<TrusteeAppointment> = {},
): TrusteeAppointment {
  return MockData.getTrusteeAppointment({
    ...from,
    trusteeId: trustee.trusteeId,
    divisionCodes: ['081', '084', '087'],
    ...override,
  });
}

/** A raw TOD appointment row for TOD trustee todId. */
function atsRow(todId: number, override: Partial<AtsAppointmentRecord> = {}): AtsAppointmentRecord {
  return {
    TRU_ID: todId,
    DISTRICT: 'Middle',
    STATE: 'Louisiana',
    CHAPTER: '7',
    STATUS: 'PA',
    ...override,
  };
}

function failed(
  atsAppointment: AtsAppointmentRecord,
  classification: FailedAppointment['classification'],
  notes: string[],
): FailedAppointment {
  return { atsAppointment, classification, notes, mapType: 'UNMAPPED', timestamp: '2026-11-30' };
}

function todResult(
  cleanAppointments: TrusteeAppointmentInput[],
  untranslated: {
    skipped?: AtsAppointmentRecord[];
    failed?: FailedAppointment[];
    autoRecoverable?: number;
  } = {},
): TrusteeAppointmentsResult {
  const failedAppointments = untranslated.failed ?? [];
  const skippedAppointments = (untranslated.skipped ?? []).map((atsAppointment) => ({
    atsAppointment,
    notes: ['Skipped per override'],
  }));
  const count = (classification: FailedAppointment['classification']) =>
    failedAppointments.filter((row) => row.classification === classification).length;
  return {
    cleanAppointments,
    failedAppointments,
    skippedAppointments,
    stats: {
      total: cleanAppointments.length + failedAppointments.length + skippedAppointments.length,
      clean: cleanAppointments.length,
      autoRecoverable: untranslated.autoRecoverable ?? 0,
      problematic: count('PROBLEMATIC'),
      uncleansable: count('UNCLEANSABLE'),
      skipped: skippedAppointments.length,
    },
  };
}

function queuedRun(runId = RUN_ID): TrusteeDataReportRun {
  return {
    runId,
    status: 'queued',
    startedBy: { id: 'user-1', name: 'Test SuperUser' },
    queuedAt: '2026-11-17T10:00:00.000Z',
  };
}

describe('RunTrusteeDataReport', () => {
  let context: ApplicationContext;
  let reportRepo: InMemoryReportRepository;
  let lockRepo: InMemoryLockRepository;
  let trusteesRepo: MockMongoRepository;
  let ats: MockAtsGateway;
  let camsTrustees: Trustee[];
  let camsAppointments: TrusteeAppointment[];
  let todAppointments: Map<number, TrusteeAppointmentsResult>;
  let officesGateway: OfficesGateway;

  const unchanged = migrated(1);
  const changedPhone = migrated(2);
  changedPhone.public = {
    ...changedPhone.public,
    phones: [{ number: '555-010-0199', type: 'office' }],
  };
  const formattingOnly = migrated(3);
  formattingOnly.public = {
    ...formattingOnly.public,
    phones: [{ number: '(555) 0003', type: 'office' }],
  };
  const noTruIds = MockData.getTrustee({ legacy: undefined });
  const missingInTod = MockData.getTrustee({ legacy: { truIds: ['99'] } });

  function linkedTo(ids: string[]) {
    return camsTrustees.filter((trustee) =>
      (trustee.legacy?.truIds ?? []).some((id) => ids.includes(id)),
    );
  }

  async function runToCompletion(pageSize: number): Promise<(number | null)[]> {
    await RunTrusteeDataReport.startRun(context, RUN_ID);
    const cursors: (number | null)[] = [];
    let cursor: number | null = null;
    do {
      ({ nextCursor: cursor } = await RunTrusteeDataReport.processPage(
        context,
        RUN_ID,
        cursor,
        pageSize,
      ));
      cursors.push(cursor);
    } while (cursor !== null);
    return cursors;
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    reportRepo = new InMemoryReportRepository();
    lockRepo = new InMemoryLockRepository();
    trusteesRepo = new MockMongoRepository();
    ats = MockAtsGateway.getInstance();
    camsTrustees = [unchanged, changedPhone, formattingOnly, noTruIds, missingInTod];
    camsAppointments = [];
    todAppointments = new Map();

    vi.spyOn(factory, 'getTrusteeDataReportRepository').mockReturnValue(reportRepo);
    vi.spyOn(factory, 'getRuntimeStateRepository').mockReturnValue(
      lockRepo as unknown as RuntimeStateRepository,
    );
    vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(trusteesRepo);
    vi.spyOn(factory, 'getAtsGateway').mockReturnValue(ats);
    vi.spyOn(trusteesRepo, 'findTrusteesByLegacyTruIds').mockImplementation(async (ids) =>
      linkedTo(ids),
    );
    vi.spyOn(trusteesRepo, 'listTrustees').mockImplementation(async () => camsTrustees);
    vi.spyOn(factory, 'getTrusteeAppointmentsRepository').mockReturnValue(trusteesRepo);
    vi.spyOn(trusteesRepo, 'getAppointmentsByTrusteeIds').mockImplementation(async (ids) =>
      camsAppointments.filter((appointment) => ids.includes(appointment.trusteeId)),
    );
    vi.spyOn(ats, 'getTrusteeAppointmentsByIds').mockImplementation(
      async (_context, ids) =>
        new Map(ids.map((id) => [id, todAppointments.get(id) ?? todResult([])])),
    );
    officesGateway = {
      getOffices: async () => MOCKED_USTP_OFFICES_ARRAY,
    } as unknown as OfficesGateway;
    vi.spyOn(factory, 'getOfficesGateway').mockReturnValue(officesGateway);

    await reportRepo.upsertRun(queuedRun());
    await lockRepo.upsert({
      documentType: 'TRUSTEE_DATA_REPORT_RUN',
      runId: RUN_ID,
      startedAt: '2026-11-17T10:00:00.000Z',
    });
  });

  describe('causes', () => {
    const edit = (
      trusteeId: string,
      override: Partial<TrusteeHistory> & { documentType: TrusteeHistory['documentType'] },
    ) =>
      ({
        id: `history-${trusteeId}`,
        trusteeId,
        updatedBy: { id: 'alex', name: 'Alex Admin' },
        updatedOn: '2026-06-01T10:00:00.000Z',
        ...override,
      }) as TrusteeHistory;

    test('should give each difference the cause found in the history of its trustee', async () => {
      const phoneEdit = edit(changedPhone.trusteeId, {
        documentType: 'AUDIT_PUBLIC_CONTACT',
        before: { ...changedPhone.public, phones: [{ number: '555-010-0002', type: 'office' }] },
        after: changedPhone.public,
      });
      const created = edit(missingInTod.trusteeId, {
        documentType: 'AUDIT_NAME',
        before: undefined,
        after: missingInTod.name,
      });
      const readHistory = vi
        .spyOn(trusteesRepo, 'listTrusteeHistoryForTrustees')
        .mockImplementation(async (ids) =>
          [phoneEdit, created].filter((entry) => ids.includes(entry.trusteeId)),
        );

      await runToCompletion(100);

      const rows = reportRepo.rowsFor(RUN_ID);
      expect(rows.find((row) => row.kind === 'field')?.cause).toEqual({
        type: 'changed-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
      expect(
        rows.find((row) => row.kind === 'cams-only' && row.camsTrusteeId === missingInTod.trusteeId)
          ?.cause,
      ).toEqual({
        type: 'created-in-cams',
        updatedBy: 'Alex Admin',
        updatedOn: '2026-06-01T10:00:00.000Z',
      });
      expect(readHistory.mock.calls[0][1]).toEqual(
        expect.arrayContaining([
          'AUDIT_NAME',
          'AUDIT_PUBLIC_CONTACT',
          'AUDIT_INTERNAL_CONTACT',
          'AUDIT_APPOINTMENT',
        ]),
      );
    });

    test('should count rows by cause across the pages and the finalize page', async () => {
      // The system's phone edit leaves that difference since load, on a regular page; the creation of
      // missingInTod is a CAMS user's, and noTruIds has none, both on the finalize page.
      const systemPhoneEdit = edit(changedPhone.trusteeId, {
        documentType: 'AUDIT_PUBLIC_CONTACT',
        updatedBy: SYSTEM_USER_REFERENCE,
        before: { ...changedPhone.public, phones: [{ number: '555-010-0002', type: 'office' }] },
        after: changedPhone.public,
      });
      const created = edit(missingInTod.trusteeId, {
        documentType: 'AUDIT_NAME',
        before: undefined,
        after: missingInTod.name,
      });
      vi.spyOn(trusteesRepo, 'listTrusteeHistoryForTrustees').mockImplementation(async (ids) =>
        [systemPhoneEdit, created].filter((entry) => ids.includes(entry.trusteeId)),
      );

      await runToCompletion(1);

      const summary = (await reportRepo.readRun(RUN_ID))?.summary;
      expect(summary?.changedOrCreatedInCams).toBe(1);
      expect(summary?.differedSinceLoad).toBe(2);
    });

    test('should read the history of trustees only CAMS has for creation entries only', async () => {
      const readHistory = vi
        .spyOn(trusteesRepo, 'listTrusteeHistoryForTrustees')
        .mockResolvedValue([]);

      await runToCompletion(100);

      const finalizeCall = readHistory.mock.calls.find(([ids]) =>
        ids.includes(missingInTod.trusteeId),
      );
      expect(finalizeCall?.[1]).toEqual(['AUDIT_NAME']);
    });

    test('should read history in chunks of at most 500 trustees', async () => {
      const many = Array.from({ length: 1001 }, (_, index) =>
        MockData.getTrustee({ trusteeId: `only-cams-${index}`, legacy: { truIds: ['99'] } }),
      );
      camsTrustees = [unchanged, ...many];
      const readHistory = vi
        .spyOn(trusteesRepo, 'listTrusteeHistoryForTrustees')
        .mockResolvedValue([]);

      await runToCompletion(100);

      const chunkSizes = readHistory.mock.calls
        .filter(([, types]) => types.length === 1)
        .map(([ids]) => ids.length);
      expect(chunkSizes).toEqual([500, 500, 1]);
    });
  });

  describe('email outcomes', () => {
    const WORKSPACE = 'workspace-guid';
    const CHANGED_ON = '2026-11-25T15:00:00.000Z';
    let logGateway: TrusteeNotificationLogGateway;

    const phoneEdit = (updatedOn: string) =>
      ({
        id: 'history-phone',
        trusteeId: changedPhone.trusteeId,
        documentType: 'AUDIT_PUBLIC_CONTACT',
        updatedBy: { id: 'alex', name: 'Alex Admin' },
        updatedOn,
        before: { ...changedPhone.public, phones: [{ number: '555-010-0002', type: 'office' }] },
        after: changedPhone.public,
      }) as TrusteeHistory;
    const created = {
      id: 'history-created',
      trusteeId: missingInTod.trusteeId,
      documentType: 'AUDIT_NAME',
      updatedBy: { id: 'alex', name: 'Alex Admin' },
      updatedOn: CHANGED_ON,
      before: undefined,
      after: missingInTod.name,
    } as TrusteeHistory;

    function withHistory(...entries: TrusteeHistory[]) {
      vi.spyOn(trusteesRepo, 'listTrusteeHistoryForTrustees').mockImplementation(async (ids) =>
        entries.filter((entry) => ids.includes(entry.trusteeId)),
      );
    }

    const rowFor = (kind: TrusteeDataDifference['kind'], trusteeId: string) =>
      reportRepo
        .rowsFor(RUN_ID)
        .find((row) => row.kind === kind && row.camsTrusteeId === trusteeId);

    beforeEach(() => {
      vi.unstubAllEnvs();
      vi.stubEnv('ANALYTICS_WORKSPACE_CUSTOMER_ID', WORKSPACE);
      logGateway = {
        findEarliestRecordTime: async () => '2026-10-01T00:00:00.000Z',
        findNotificationRecords: async () => [
          {
            trusteeId: changedPhone.trusteeId,
            loggedAt: '2026-11-25T15:02:00.000Z',
            attempted: 2,
            failed: 0,
          },
        ],
      };
      vi.spyOn(factory, 'getTrusteeNotificationLogGateway').mockImplementation(() => logGateway);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    test('should store how far back email records go and the outcome of each CAMS-caused row', async () => {
      withHistory(phoneEdit(CHANGED_ON), created);
      const earliest = vi.spyOn(logGateway, 'findEarliestRecordTime');

      await runToCompletion(100);

      const run = await reportRepo.readRun(RUN_ID);
      expect(run?.emailRecords).toEqual({ available: true, from: '2026-10-01T00:00:00.000Z' });
      expect(earliest).toHaveBeenCalledWith(WORKSPACE, PER_TRUSTEE_LOGGING_BEGAN);
      expect(rowFor('field', changedPhone.trusteeId)?.emailOutcome).toEqual('sent');
      expect(rowFor('cams-only', missingInTod.trusteeId)?.emailOutcome).toEqual(
        'no-email-for-new-trustees',
      );
      expect(rowFor('cams-only', noTruIds.trusteeId)?.emailOutcome).toBeUndefined();
      expect(run?.summary?.emailOutcomes).toEqual(
        expect.objectContaining({ sent: 1, 'no-email-for-new-trustees': 1, 'no-record': 0 }),
      );
    });

    test('should query records once for a page, for only the trustees whose outcome needs them', async () => {
      withHistory(phoneEdit(CHANGED_ON), created);
      const query = vi.spyOn(logGateway, 'findNotificationRecords');

      await runToCompletion(100);

      expect(query).toHaveBeenCalledTimes(1);
      expect(query).toHaveBeenCalledWith(WORKSPACE, [changedPhone.trusteeId], CHANGED_ON);
    });

    test('should query once from the earliest change, naming each trustee once, and match each row to its own change', async () => {
      const appointment = camsAppointment(changedPhone, todAppointment());
      camsAppointments = [appointment];
      const createdOn = '2026-11-20T10:00:00.000Z';
      const appointmentCreated = {
        id: 'history-appointment',
        trusteeId: changedPhone.trusteeId,
        documentType: 'AUDIT_APPOINTMENT',
        appointmentId: appointment.id,
        updatedBy: { id: 'alex', name: 'Alex Admin' },
        updatedOn: createdOn,
        before: undefined,
        after: appointment,
      } as unknown as TrusteeHistory;
      withHistory(phoneEdit(CHANGED_ON), appointmentCreated);
      const query = vi.spyOn(logGateway, 'findNotificationRecords');

      await runToCompletion(100);

      expect(query).toHaveBeenCalledTimes(1);
      expect(query).toHaveBeenCalledWith(WORKSPACE, [changedPhone.trusteeId], createdOn);
      // The one record is 2 minutes after the phone edit, days after the appointment was created.
      expect(rowFor('field', changedPhone.trusteeId)?.emailOutcome).toEqual('sent');
      expect(rowFor('appointment-cams-only', changedPhone.trusteeId)?.emailOutcome).toEqual(
        'no-record',
      );
    });

    test('should not query records for a change before emails existed', async () => {
      withHistory(phoneEdit('2026-06-01T10:00:00.000Z'));
      const query = vi.spyOn(logGateway, 'findNotificationRecords');

      await runToCompletion(100);

      expect(query).not.toHaveBeenCalled();
      expect(rowFor('field', changedPhone.trusteeId)?.emailOutcome).toEqual('before-emails');
    });

    test.each([
      ['the workspace is not configured', () => vi.stubEnv('ANALYTICS_WORKSPACE_CUSTOMER_ID', '')],
      [
        'the earliest-record query fails',
        () =>
          vi.spyOn(logGateway, 'findEarliestRecordTime').mockRejectedValue(new Error('Forbidden')),
      ],
      [
        'the workspace holds no records',
        () => vi.spyOn(logGateway, 'findEarliestRecordTime').mockResolvedValue(undefined),
      ],
    ])('should complete without email records when %s', async (_label, setUp) => {
      setUp();
      withHistory(phoneEdit(CHANGED_ON), created);
      const warn = vi.spyOn(context.logger, 'warn');
      const query = vi.spyOn(logGateway, 'findNotificationRecords');

      await runToCompletion(100);

      const run = await reportRepo.readRun(RUN_ID);
      expect(run?.status).toEqual('completed');
      expect(run?.emailRecords).toEqual({ available: false });
      expect(warn).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining('email records not available'),
      );
      expect(query).not.toHaveBeenCalled();
      expect(rowFor('field', changedPhone.trusteeId)?.cause?.type).toEqual('changed-in-cams');
      expect(rowFor('field', changedPhone.trusteeId)?.emailOutcome).toBeUndefined();
      expect(rowFor('cams-only', missingInTod.trusteeId)?.emailOutcome).toEqual(
        'no-email-for-new-trustees',
      );
    });

    test.each([
      [
        'the records query fails',
        () =>
          vi.spyOn(logGateway, 'findNotificationRecords').mockRejectedValue(new Error('Throttled')),
        'Throttled',
      ],
      [
        'the workspace setting is removed after the run started',
        () => vi.stubEnv('ANALYTICS_WORKSPACE_CUSTOMER_ID', ''),
        'ANALYTICS_WORKSPACE_CUSTOMER_ID',
      ],
    ])(
      'should record the page without record-dependent outcomes when %s',
      async (_label, breakRecords, reason) => {
        withHistory(phoneEdit(CHANGED_ON));
        await RunTrusteeDataReport.startRun(context, RUN_ID);
        breakRecords();
        const warn = vi.spyOn(context.logger, 'warn');

        await RunTrusteeDataReport.processPage(context, RUN_ID, null, 100);

        expect(rowFor('field', changedPhone.trusteeId)?.cause?.type).toEqual('changed-in-cams');
        expect(rowFor('field', changedPhone.trusteeId)?.emailOutcome).toBeUndefined();
        expect(warn).toHaveBeenCalledWith(expect.anything(), expect.stringContaining(reason));
      },
    );

    test('should leave a change without an outcome while its log line could still arrive', async () => {
      const justNow = new Date(Date.now() - 60_000).toISOString();
      withHistory(phoneEdit(justNow));
      vi.spyOn(logGateway, 'findNotificationRecords').mockResolvedValue([]);

      await runToCompletion(100);

      expect(rowFor('field', changedPhone.trusteeId)?.emailOutcome).toBeUndefined();
    });

    test('should give no record-dependent outcome on a run started before email outcomes existed', async () => {
      withHistory(phoneEdit(CHANGED_ON));
      const query = vi.spyOn(logGateway, 'findNotificationRecords');
      await reportRepo.upsertRun({ ...queuedRun(), status: 'running' });

      await RunTrusteeDataReport.processPage(context, RUN_ID, null, 100);

      expect(rowFor('field', changedPhone.trusteeId)?.emailOutcome).toBeUndefined();
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe('startRun', () => {
    test('should move a queued run to running', async () => {
      expect(await RunTrusteeDataReport.startRun(context, RUN_ID)).toBe('started');

      const run = await reportRepo.readRun(RUN_ID);
      expect(run).toEqual(
        expect.objectContaining({ status: 'running', startedAt: expect.any(String) }),
      );
    });

    test('should skip a run that is no longer queued, such as a redelivered start', async () => {
      await reportRepo.upsertRun({ ...queuedRun(), status: 'running' });
      const upsertSpy = vi.spyOn(reportRepo, 'upsertRun');

      expect(await RunTrusteeDataReport.startRun(context, RUN_ID)).toBe('skipped');
      expect(upsertSpy).not.toHaveBeenCalled();
    });

    test('should skip a run that does not exist', async () => {
      expect(await RunTrusteeDataReport.startRun(context, 'missing')).toBe('skipped');
    });

    test('should not overwrite a run that finished while email records were measured', async () => {
      vi.spyOn(factory, 'getTrusteeNotificationLogGateway').mockImplementation(() => ({
        findEarliestRecordTime: async () => {
          // A duplicate start's run finishes while this one waits on Log Analytics.
          await reportRepo.upsertRun({ ...queuedRun(), status: 'completed' });
          return '2026-10-01T00:00:00.000Z';
        },
        findNotificationRecords: async () => [],
      }));
      vi.stubEnv('ANALYTICS_WORKSPACE_CUSTOMER_ID', 'workspace');

      expect(await RunTrusteeDataReport.startRun(context, RUN_ID)).toBe('skipped');
      expect((await reportRepo.readRun(RUN_ID))?.status).toEqual('completed');
      vi.unstubAllEnvs();
    });

    test('should fail a run that does not hold the lock', async () => {
      lockRepo.docs.clear();

      expect(await RunTrusteeDataReport.startRun(context, RUN_ID)).toBe('skipped');
      expect(await reportRepo.readRun(RUN_ID)).toEqual(
        expect.objectContaining({ status: 'failed', failureMessage: expect.any(String) }),
      );
    });
  });

  describe('fax', () => {
    const TOD_FAX = '212-555-0188';
    /** Matches TOD 1 except for its Fax number. */
    const changedFax = migrated(1);
    changedFax.public = {
      ...changedFax.public,
      phones: [...changedFax.public.phones!, { number: '212-555-0199', type: 'fax' }],
    };
    const faxRows = () => reportRepo.rowsFor(RUN_ID).filter((row) => row.field === 'fax');

    beforeEach(() => {
      vi.unstubAllEnvs();
      camsTrustees = [changedFax, changedPhone];
      vi.spyOn(ats, 'getTrusteesPage').mockImplementation(async (_context, cursor) =>
        cursor === null
          ? [{ ...mockAtsTrusteeRecord(1), FAX: TOD_FAX }, mockAtsTrusteeRecord(2)]
          : [],
      );
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    test('should list and count fax differences when the run starts with the flag on', async () => {
      context.featureFlags['trustee-public-office-fax'] = true;

      await runToCompletion(100);

      expect(faxRows()).toEqual([
        expect.objectContaining({
          camsTrusteeId: changedFax.trusteeId,
          camsValue: '212-555-0199',
          todValue: TOD_FAX,
        }),
      ]);
      const run = await reportRepo.readRun(RUN_ID);
      expect(run?.comparesFax).toBe(true);
      expect(run?.summary).toEqual(
        expect.objectContaining({
          fieldDifferences: 2,
          fieldDifferencesByField: expect.objectContaining({ fax: 1, phone: 1 }),
        }),
      );
    });

    test('should leave fax out of a run started with the flag off, even if it goes on mid-run', async () => {
      context.featureFlags['trustee-public-office-fax'] = false;
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      context.featureFlags['trustee-public-office-fax'] = true;

      await RunTrusteeDataReport.processPage(context, RUN_ID, null);
      await RunTrusteeDataReport.processPage(context, RUN_ID, 2);

      expect(faxRows()).toEqual([]);
      const run = await reportRepo.readRun(RUN_ID);
      expect(run?.comparesFax).toBe(false);
      expect(run?.summary).toEqual(
        expect.objectContaining({
          fieldDifferences: 1,
          fieldDifferencesByField: expect.objectContaining({ fax: 0, phone: 1 }),
        }),
      );
    });

    test('should leave fax out of a run started before runs recorded whether they compare it', async () => {
      context.featureFlags['trustee-public-office-fax'] = true;
      await reportRepo.upsertRun({ ...queuedRun(), status: 'running' });

      await RunTrusteeDataReport.processPage(context, RUN_ID, null);

      expect(reportRepo.rowsFor(RUN_ID).filter((row) => row.kind === 'field')).toEqual([
        expect.objectContaining({ camsTrusteeId: changedPhone.trusteeId, field: 'phone' }),
      ]);
    });

    test.each([
      { flag: true, expected: [['fax']] },
      { flag: false, expected: [] },
    ])(
      'should list TOD records that disagree only on fax when the flag is on, not off: $flag',
      async ({ flag, expected }) => {
        context.featureFlags['trustee-public-office-fax'] = flag;
        camsTrustees = [migrated(1, { legacy: { truIds: ['1', '2'] } })];
        vi.spyOn(ats, 'getTrusteesPage').mockImplementation(async (_context, cursor) =>
          cursor === null
            ? [
                { ...mockAtsTrusteeRecord(1), FAX: TOD_FAX },
                { ...mockAtsTrusteeRecord(1), ID: 2, FAX: '212-555-0177' },
              ]
            : [],
        );

        await runToCompletion(100);

        const disagreeing = reportRepo
          .rowsFor(RUN_ID)
          .filter((row) => row.kind === 'tod-records-disagree');
        expect(disagreeing.map((row) => row.disagreeingFields)).toEqual(expected);
        const run = await reportRepo.readRun(RUN_ID);
        expect(run?.summary?.todRecordsDisagree).toBe(expected.length);
      },
    );

    test('should show who changed the fax number and whether the Office of Oversight was emailed', async () => {
      const changedOn = '2026-11-25T15:00:00.000Z';
      context.featureFlags['trustee-public-office-fax'] = true;
      vi.stubEnv('ANALYTICS_WORKSPACE_CUSTOMER_ID', 'workspace-guid');
      vi.spyOn(factory, 'getTrusteeNotificationLogGateway').mockReturnValue({
        findEarliestRecordTime: async () => '2026-10-01T00:00:00.000Z',
        findNotificationRecords: async () => [
          {
            trusteeId: changedFax.trusteeId,
            loggedAt: '2026-11-25T15:02:00.000Z',
            attempted: 1,
            failed: 0,
          },
        ],
      });
      vi.spyOn(trusteesRepo, 'listTrusteeHistoryForTrustees').mockResolvedValue([
        {
          id: 'history-fax',
          trusteeId: changedFax.trusteeId,
          documentType: 'AUDIT_PUBLIC_CONTACT',
          updatedBy: { id: 'alex', name: 'Alex Admin' },
          updatedOn: changedOn,
          before: migrated(1).public,
          after: changedFax.public,
        } as TrusteeHistory,
        // A later edit of another public contact field, which does not explain the fax.
        {
          id: 'history-email',
          trusteeId: changedFax.trusteeId,
          documentType: 'AUDIT_PUBLIC_CONTACT',
          updatedBy: { id: 'blair', name: 'Blair Admin' },
          updatedOn: '2026-11-26T15:00:00.000Z',
          before: { ...changedFax.public, email: 'before@example.com' },
          after: changedFax.public,
        } as TrusteeHistory,
      ]);

      await runToCompletion(100);

      expect(faxRows()).toEqual([
        expect.objectContaining({
          cause: { type: 'changed-in-cams', updatedBy: 'Alex Admin', updatedOn: changedOn },
          emailOutcome: 'sent',
        }),
      ]);
    });
  });

  describe('appointments', () => {
    const panel = todAppointment();
    const standing = todAppointment({ chapter: '13', appointmentType: 'standing' });
    const caseByCase = todAppointment({ chapter: '11', appointmentType: 'case-by-case' });

    test('should report appointment differences and narrowed divisions for each compared trustee', async () => {
      todAppointments.set(1, todResult([panel, standing]));
      camsAppointments = [
        camsAppointment(unchanged, panel, {
          status: 'voluntarily-suspended',
          divisionCodes: ['081'],
        }),
        camsAppointment(unchanged, caseByCase),
      ];

      await runToCompletion(2);

      const rows = reportRepo
        .rowsFor(RUN_ID)
        .filter((row) => row.kind.startsWith('appointment-'))
        .map((row) => [row.kind, row.camsTrusteeId, row.appointment?.chapter, row.field]);
      expect(rows).toEqual([
        ['appointment-tod-only', unchanged.trusteeId, '13', undefined],
        ['appointment-field', unchanged.trusteeId, '7', 'status'],
        ['appointment-divisions-narrowed', unchanged.trusteeId, '7', undefined],
        ['appointment-cams-only', unchanged.trusteeId, '11', undefined],
      ]);
      // Slice 1 counts are the same as with no appointments: appointment rows count only as such.
      expect((await reportRepo.readRun(RUN_ID))?.summary).toEqual(
        expect.objectContaining({
          trusteesCompared: 3,
          todOnly: 2,
          camsOnly: 2,
          fieldDifferences: 1,
          appointmentsTodOnly: 1,
          appointmentsCamsOnly: 1,
          appointmentFieldDifferences: 1,
          appointmentFieldDifferencesByField: { status: 1, appointedDate: 0, effectiveDate: 0 },
          appointmentsDivisionsNarrowed: 1,
        }),
      );
    });

    test('should list a CAMS appointment as in CAMS only when TOD has no appointments for the trustee', async () => {
      camsAppointments = [camsAppointment(changedPhone, panel)];

      await runToCompletion(2);

      expect(
        reportRepo
          .rowsFor(RUN_ID)
          .filter((row) => row.kind.startsWith('appointment-'))
          .map((row) => [row.kind, row.camsTrusteeId]),
      ).toEqual([['appointment-cams-only', changedPhone.trusteeId]]);
    });

    test('should store a row for each TOD appointment not translated and count exactly those rows', async () => {
      // autoRecoverable rows were translated, so they are not listed.
      todAppointments.set(
        1,
        todResult([], {
          skipped: [atsRow(1, { CHAPTER: '11' })],
          failed: [failed(atsRow(1, { STATUS: 'ZZ' }), 'PROBLEMATIC', ['Unknown status', 'Check'])],
          autoRecoverable: 5,
        }),
      );
      todAppointments.set(
        3,
        todResult([], {
          failed: [
            failed(atsRow(3, { DISTRICT: '', STATE: undefined }), 'UNCLEANSABLE', ['No district']),
          ],
        }),
      );

      await runToCompletion(2);

      const rows = reportRepo
        .rowsFor(RUN_ID)
        .filter((row) => row.kind === 'tod-appointment-not-translated')
        .map(({ runId: _r, pageKey: _p, ...row }) => row);
      expect(rows).toEqual([
        {
          kind: 'tod-appointment-not-translated',
          camsTrusteeId: unchanged.trusteeId,
          trusteeName: unchanged.name,
          todIds: ['1'],
          todAppointment: { district: 'Middle', state: 'Louisiana', chapter: '11', status: 'PA' },
          reason: 'Skipped by the override file',
        },
        {
          kind: 'tod-appointment-not-translated',
          camsTrusteeId: unchanged.trusteeId,
          trusteeName: unchanged.name,
          todIds: ['1'],
          todAppointment: { district: 'Middle', state: 'Louisiana', chapter: '7', status: 'ZZ' },
          reason: 'Unknown status; Check',
        },
        {
          kind: 'tod-appointment-not-translated',
          camsTrusteeId: formattingOnly.trusteeId,
          trusteeName: formattingOnly.name,
          todIds: ['3'],
          todAppointment: { district: '', state: undefined, chapter: '7', status: 'PA' },
          reason: 'No district',
        },
      ]);
      const summary = (await reportRepo.readRun(RUN_ID))?.summary;
      expect(summary?.todAppointmentsNotTranslated).toBe(3);
      // Not-translated rows count only as such.
      expect(summary).toEqual(
        expect.objectContaining({
          todOnly: 2,
          camsOnly: 2,
          fieldDifferences: 1,
          appointmentsTodOnly: 0,
          appointmentsCamsOnly: 0,
          appointmentFieldDifferences: 0,
          appointmentsDivisionsNarrowed: 0,
        }),
      );
    });

    test('should store one row per not-translated TOD appointment when two compared trustees link the same TOD ID', async () => {
      camsTrustees = [unchanged, { ...changedPhone, legacy: { truIds: ['2', '1'] } }];
      todAppointments.set(1, todResult([], { skipped: [atsRow(1)] }));

      await runToCompletion(2);

      const rows = reportRepo
        .rowsFor(RUN_ID)
        .filter((row) => row.kind === 'tod-appointment-not-translated');
      expect(rows.map((row) => row.camsTrusteeId)).toEqual([unchanged.trusteeId]);
      expect((await reportRepo.readRun(RUN_ID))?.summary?.todAppointmentsNotTranslated).toBe(1);
    });

    test('should read TOD appointments, CAMS appointments and offices once for a page', async () => {
      const todRead = vi.spyOn(ats, 'getTrusteeAppointmentsByIds');
      const camsRead = vi.spyOn(trusteesRepo, 'getAppointmentsByTrusteeIds');
      const officesRead = vi.spyOn(officesGateway, 'getOffices');

      await RunTrusteeDataReport.startRun(context, RUN_ID);
      await RunTrusteeDataReport.processPage(context, RUN_ID, null, 2);

      expect(todRead.mock.calls).toEqual([[context, [1, 2]]]);
      expect(camsRead.mock.calls).toEqual([[[unchanged.trusteeId, changedPhone.trusteeId]]]);
      expect(officesRead).toHaveBeenCalledTimes(1);
    });

    test('should not count a retried page twice', async () => {
      todAppointments.set(1, todResult([panel, standing]));

      // The first page is processed, then processed again as a redelivered message would.
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      await RunTrusteeDataReport.processPage(context, RUN_ID, null, 2);
      await runToCompletion(2);

      expect((await reportRepo.readRun(RUN_ID))?.summary?.appointmentsTodOnly).toBe(2);
      expect(
        reportRepo.rowsFor(RUN_ID).filter((row) => row.kind === 'appointment-tod-only'),
      ).toHaveLength(2);
    });

    test('should compare a merged trustee split across pages once, with the appointments of every linked TOD record in truIds order', async () => {
      // Linked to TOD 5 (page 3) and 2 (page 1); compared on page 1, which holds its lowest ID.
      const merged = migrated(2, { legacy: { truIds: ['5', '2'] } });
      camsTrustees = [merged];
      todAppointments.set(5, todResult([panel]));
      todAppointments.set(2, todResult([{ ...panel, status: 'resigned' }, standing]));
      camsAppointments = [camsAppointment(merged, panel)];
      const todRead = vi.spyOn(ats, 'getTrusteeAppointmentsByIds');
      const appointmentRows = () =>
        reportRepo.rowsFor(RUN_ID).filter((row) => row.kind.startsWith('appointment-'));

      await RunTrusteeDataReport.startRun(context, RUN_ID);
      let { nextCursor } = await RunTrusteeDataReport.processPage(context, RUN_ID, null, 2);
      expect(appointmentRows()).toHaveLength(1);
      while (nextCursor !== null) {
        ({ nextCursor } = await RunTrusteeDataReport.processPage(context, RUN_ID, nextCursor, 2));
      }

      // Pages without a compared trustee read no appointments.
      expect(todRead).toHaveBeenCalledTimes(1);
      // TOD 5 is read first, so its active panel appointment wins over TOD 2's resigned one.
      expect(
        reportRepo
          .rowsFor(RUN_ID)
          .filter((row) => row.kind.startsWith('appointment-'))
          .map((row) => [row.kind, row.appointment?.chapter, row.todIds]),
      ).toEqual([['appointment-tod-only', '13', ['5', '2']]]);
    });

    test('should fail the page when the TOD appointment read fails', async () => {
      vi.spyOn(ats, 'getTrusteeAppointmentsByIds').mockRejectedValue(new Error('TOD down'));
      await RunTrusteeDataReport.startRun(context, RUN_ID);

      await expect(RunTrusteeDataReport.processPage(context, RUN_ID, null, 2)).rejects.toThrow(
        'TOD down',
      );
      expect(reportRepo.rowsFor(RUN_ID)).toEqual([]);
    });
  });

  describe('a full run', () => {
    test('should page through TOD in cursor order until a page is empty', async () => {
      expect(await runToCompletion(2)).toEqual([2, 4, 6, null]);
    });

    test('should report tod-only, cams-only and field differences', async () => {
      await runToCompletion(2);

      const rows = reportRepo.rowsFor(RUN_ID);
      expect(rows.filter((row) => row.kind === 'tod-only').map((row) => row.todIds)).toEqual([
        ['4'],
        ['5'],
      ]);
      expect(
        rows.filter((row) => row.kind === 'cams-only').map((row) => row.camsTrusteeId),
      ).toEqual([noTruIds.trusteeId, missingInTod.trusteeId]);
      expect(rows.filter((row) => row.kind === 'field')).toEqual([
        expect.objectContaining({
          camsTrusteeId: changedPhone.trusteeId,
          field: 'phone',
          camsValue: '555-010-0199',
          todValue: '555-0002',
        }),
      ]);
    });

    test('should list an unlinked trustee whose TOD status is empty as tod-only, flagged for review', async () => {
      // Unlinked mock TOD trustees are 4 and 5 (active by default) and 6 (inactive). This stub
      // makes every unlinked trustee a candidate, with 4 and 6 in scope only for an empty status.
      // 4 and 6 are on different pages, so the run must add the two pages' counts.
      vi.spyOn(ats, 'getTodOnlyCandidates').mockImplementation(async (_context, ids) =>
        ids.map((id) => ({ id, statusMissing: id === 4 || id === 6 })),
      );

      await runToCompletion(2);

      const todOnly = reportRepo.rowsFor(RUN_ID).filter((row) => row.kind === 'tod-only');
      expect(todOnly.map((row) => [row.todIds, row.todStatusMissing])).toEqual([
        [['4'], true],
        [['5'], undefined],
        [['6'], true],
      ]);
      expect((await reportRepo.readRun(RUN_ID))?.summary).toEqual(
        expect.objectContaining({ todOnly: 3, todOnlyStatusMissing: 2 }),
      );
    });

    test('should complete the run with a summary, and release the lock', async () => {
      await runToCompletion(2);

      expect(await reportRepo.readRun(RUN_ID)).toEqual(
        expect.objectContaining({
          status: 'completed',
          finishedAt: expect.any(String),
          summary: expect.objectContaining({
            trusteesCompared: 3,
            todOnly: 2,
            todOnlyStatusMissing: 0,
            camsOnly: 2,
            fieldDifferences: 1,
            fieldDifferencesByField: expect.objectContaining({ phone: 1 }),
          }),
        }),
      );
      expect(await reportRepo.readLatestCompletedRun()).toEqual(
        expect.objectContaining({ runId: RUN_ID }),
      );
      expect(lockRepo.holder()).toBeUndefined();
    });

    test('should compare a trustee linked to TOD records on different pages exactly once, against all of them', async () => {
      // Linked to TOD 2 (page 1) and 5 (page 3); its email differs from both records.
      const merged = migrated(2, { legacy: { truIds: ['2', '5'] } });
      merged.public = { ...merged.public, email: 'merged@example.com' };
      camsTrustees = [merged];
      const ids = vi.spyOn(ats, 'getTrusteesByIds');

      await runToCompletion(2);

      const fieldRows = reportRepo.rowsFor(RUN_ID).filter((row) => row.kind === 'field');
      expect(fieldRows).toEqual([
        expect.objectContaining({
          camsTrusteeId: merged.trusteeId,
          field: 'email',
          todIds: ['2', '5'],
        }),
      ]);
      expect(ids).toHaveBeenCalledWith(context, [5]);
      expect((await reportRepo.readRun(RUN_ID))?.summary?.trusteesCompared).toBe(1);
    });

    test('should list a trustee whose linked TOD records disagree once, with every record across pages', async () => {
      // The mock records 2 and 5 hold different names, contacts and addresses.
      const merged = migrated(2, { legacy: { truIds: ['2', '5'] } });
      camsTrustees = [merged];

      await runToCompletion(2);

      expect(
        reportRepo.rowsFor(RUN_ID).filter((row) => row.kind === 'tod-records-disagree'),
      ).toEqual([
        expect.objectContaining({
          camsTrusteeId: merged.trusteeId,
          todIds: ['2', '5'],
          todRecords: [
            expect.objectContaining({ todId: '2' }),
            expect.objectContaining({ todId: '5' }),
          ],
        }),
      ]);
      expect((await reportRepo.readRun(RUN_ID))?.summary?.todRecordsDisagree).toBe(1);
    });

    test('should replace the previously completed run and its rows', async () => {
      const previous: TrusteeDataReportRun = {
        ...queuedRun('run-old'),
        status: 'completed',
        finishedAt: '2026-11-16T10:00:00.000Z',
      };
      await reportRepo.upsertRun(previous);
      reportRepo.seedRows('run-old', [{ kind: 'tod-only', todIds: ['1'], trusteeName: 'A' }]);

      await runToCompletion(100);

      expect(await reportRepo.readRun('run-old')).toBeNull();
      expect(reportRepo.rowsFor('run-old')).toEqual([]);
    });

    test('should remove every older completed run, including one an earlier run could not remove', async () => {
      for (const [runId, finishedAt] of [
        ['run-older', '2026-11-15T10:00:00.000Z'],
        ['run-old', '2026-11-16T10:00:00.000Z'],
      ]) {
        await reportRepo.upsertRun({ ...queuedRun(runId), status: 'completed', finishedAt });
        reportRepo.seedRows(runId, [{ kind: 'tod-only', todIds: ['1'], trusteeName: 'A' }]);
      }

      await runToCompletion(100);

      expect([...reportRepo.runs.keys()]).toEqual([RUN_ID]);
      expect(reportRepo.rowsFor('run-older')).toEqual([]);
      expect(reportRepo.rowsFor('run-old')).toEqual([]);
    });

    test('should still complete and release the lock if removing the previous run fails', async () => {
      await reportRepo.upsertRun({
        ...queuedRun('run-old'),
        status: 'completed',
        finishedAt: '2026-11-16T10:00:00.000Z',
      });
      vi.spyOn(reportRepo, 'deleteRun').mockRejectedValue(new Error('boom'));

      await runToCompletion(100);

      expect((await reportRepo.readRun(RUN_ID))?.status).toBe('completed');
      expect(lockRepo.holder()).toBeUndefined();
    });

    test('should write nothing to TOD, the trustees collection or appointment collections', async () => {
      const writes = [
        'createTrustee',
        'createTrusteeHistory',
        'updateTrustee',
        'createTrusteeOversightAssignment',
        'updateTrusteeOversightAssignment',
        'setPhoneticTokens',
        'setZoomInfo',
        'deleteAll',
        'createAppointment',
        'updateAppointment',
        'delete',
      ] as const;
      const writeSpies = writes.map((method) => vi.spyOn(trusteesRepo, method));
      const caseAppointmentsRepo = vi.spyOn(factory, 'getTrusteeCaseAppointmentsRepository');
      const sql = vi.spyOn(ats, 'executeQuery');

      await runToCompletion(2);

      [...writeSpies, caseAppointmentsRepo, sql].forEach((spy) =>
        expect(spy).not.toHaveBeenCalled(),
      );
    });
  });

  describe('error paths', () => {
    test('should still complete if releasing the lock fails, leaving it to go stale', async () => {
      vi.spyOn(lockRepo, 'delete').mockRejectedValue(new Error('boom'));

      await runToCompletion(100);

      expect((await reportRepo.readRun(RUN_ID))?.status).toBe('completed');
    });

    test('should throw at finalize when the run document is gone', async () => {
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      reportRepo.runs.delete(RUN_ID);

      // Page 6 onward is empty, so this page finalizes the run.
      await expect(RunTrusteeDataReport.processPage(context, RUN_ID, 6, 100)).rejects.toThrow(
        'not found',
      );
    });

    test('should throw when the lock cannot be read', async () => {
      vi.spyOn(lockRepo, 'read').mockRejectedValue(new Error('Cosmos unavailable'));

      await expect(RunTrusteeDataReport.processPage(context, RUN_ID, null, 2)).rejects.toThrow(
        'Cosmos unavailable',
      );
    });
  });

  describe('processPage', () => {
    test('should not rewrite the run document while paging', async () => {
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      const upsertSpy = vi.spyOn(reportRepo, 'upsertRun');

      expect(await RunTrusteeDataReport.processPage(context, RUN_ID, null, 2)).toEqual({
        nextCursor: 2,
      });
      expect(upsertSpy).not.toHaveBeenCalled();
    });

    test('should record a retried page once, so rows and counts are not doubled', async () => {
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      await RunTrusteeDataReport.processPage(context, RUN_ID, null, 2);

      await runToCompletion(2); // processes the first page again, as a throttling retry would

      const rows = reportRepo.rowsFor(RUN_ID);
      expect(rows.filter((row) => row.kind === 'field')).toHaveLength(1);
      expect(rows.filter((row) => row.kind === 'tod-only')).toHaveLength(2);
      expect((await reportRepo.readRun(RUN_ID))?.summary).toEqual(
        expect.objectContaining({
          trusteesCompared: 3,
          todOnly: 2,
          camsOnly: 2,
          fieldDifferences: 1,
        }),
      );
    });

    test('should write nothing for a page if the lock is taken over while it is read', async () => {
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      const readPage = ats.getTrusteesPage.bind(ats);
      vi.spyOn(ats, 'getTrusteesPage').mockImplementationOnce(async (...args) => {
        lockRepo.docs.set('TRUSTEE_DATA_REPORT_RUN', {
          documentType: 'TRUSTEE_DATA_REPORT_RUN',
          runId: 'someone-else',
          startedAt: '2026-11-17T12:00:00.000Z',
        });
        return readPage(...args);
      });

      await expect(RunTrusteeDataReport.processPage(context, RUN_ID, null, 2)).rejects.toThrow(
        'no longer holds the run lock',
      );
      expect(reportRepo.rowsFor(RUN_ID)).toEqual([]);
    });

    test('should not complete a run whose lock is taken over while it finalizes', async () => {
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      vi.spyOn(trusteesRepo, 'listTrustees').mockImplementationOnce(async () => {
        lockRepo.docs.set('TRUSTEE_DATA_REPORT_RUN', {
          documentType: 'TRUSTEE_DATA_REPORT_RUN',
          runId: 'someone-else',
          startedAt: '2026-11-17T12:00:00.000Z',
        });
        return camsTrustees;
      });

      await expect(RunTrusteeDataReport.processPage(context, RUN_ID, 6, 100)).rejects.toThrow(
        'no longer holds the run lock',
      );
      expect((await reportRepo.readRun(RUN_ID))?.status).toBe('running');
    });

    test('should throw when the run no longer holds the lock', async () => {
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      lockRepo.docs.set('TRUSTEE_DATA_REPORT_RUN', {
        documentType: 'TRUSTEE_DATA_REPORT_RUN',
        runId: 'someone-else',
        startedAt: '2026-11-17T12:00:00.000Z',
      });

      await expect(RunTrusteeDataReport.processPage(context, RUN_ID, null, 2)).rejects.toThrow(
        'no longer holds the run lock',
      );
    });
  });

  describe('edge cases', () => {
    test('should complete with all-zero counts when TOD and CAMS have no trustees', async () => {
      vi.spyOn(ats, 'getTrusteesPage').mockResolvedValue([]);
      camsTrustees = [];

      await runToCompletion(100);

      expect(await reportRepo.readRun(RUN_ID)).toEqual(
        expect.objectContaining({
          status: 'completed',
          summary: expect.objectContaining({
            trusteesCompared: 0,
            todOnly: 0,
            todOnlyStatusMissing: 0,
            camsOnly: 0,
            fieldDifferences: 0,
          }),
        }),
      );
    });

    test('should complete a run when a page recorded by an earlier release lacks the appointment counts', async () => {
      vi.spyOn(ats, 'getTrusteesPage').mockResolvedValue([]);
      camsTrustees = [];
      reportRepo.pages.push({
        runId: RUN_ID,
        pageKey: 'before-deploy',
        summary: {
          trusteesCompared: 4,
          todOnly: 1,
          camsOnly: 0,
          fieldDifferences: 2,
          fieldDifferencesByField: {
            name: 0,
            companyName: 0,
            publicAddress: 0,
            internalAddress: 0,
            phone: 2,
            email: 0,
          },
        },
      });

      await runToCompletion(100);

      expect((await reportRepo.readRun(RUN_ID))?.summary).toEqual(
        expect.objectContaining({
          trusteesCompared: 4,
          todOnly: 1,
          fieldDifferences: 2,
          fieldDifferencesByField: expect.objectContaining({ phone: 2, fax: 0 }),
          appointmentsTodOnly: 0,
          appointmentFieldDifferences: 0,
          appointmentFieldDifferencesByField: { status: 0, appointedDate: 0, effectiveDate: 0 },
          todAppointmentsNotTranslated: 0,
          changedOrCreatedInCams: 0,
          differedSinceLoad: 0,
          emailOutcomes: {
            sent: 0,
            failed: 0,
            'no-record': 0,
            'before-emails': 0,
            'older-than-records': 0,
            'no-email-for-new-trustees': 0,
            'no-email-for-internal-contact-changes': 0,
          },
        }),
      );
    });

    test('should report a CAMS trustee whose only TOD ID is not a number as CAMS-only, without querying TOD for it', async () => {
      const malformed = MockData.getTrustee({ legacy: { truIds: ['not-a-number'] } });
      camsTrustees = [malformed];
      const lookup = vi.spyOn(ats, 'getTrusteesByIds');

      await runToCompletion(100);

      expect(reportRepo.rowsFor(RUN_ID)).toContainEqual(
        expect.objectContaining({ kind: 'cams-only', camsTrusteeId: malformed.trusteeId }),
      );
      lookup.mock.calls.forEach(([, ids]) => expect(ids.every(Number.isInteger)).toBe(true));
    });

    test('should not query TOD for a non-numeric linked ID that is off the page, and still compare the trustee once', async () => {
      const mixed = migrated(1, { legacy: { truIds: ['1', 'not-a-number'] } });
      camsTrustees = [mixed];
      const lookup = vi.spyOn(ats, 'getTrusteesByIds');

      await runToCompletion(100);

      lookup.mock.calls.forEach(([, ids]) => expect(ids.every(Number.isInteger)).toBe(true));
      expect((await reportRepo.readRun(RUN_ID))?.summary?.trusteesCompared).toBe(1);
    });

    test('should still release the lock when failing a run whose document is gone', async () => {
      reportRepo.runs.delete(RUN_ID);

      await RunTrusteeDataReport.failRun(context, RUN_ID, 'TOD query failed');

      expect(lockRepo.holder()).toBeUndefined();
      expect(await reportRepo.readRun(RUN_ID)).toBeNull();
    });
  });

  describe('failRun', () => {
    test('should leave a completed run and its results alone, only releasing a lock it still holds', async () => {
      await runToCompletion(100);
      const completed = await reportRepo.readRun(RUN_ID);
      const rows = reportRepo.rowsFor(RUN_ID);
      // As after a failed lock release that later went stale, or a redelivered final page.
      lockRepo.docs.set('TRUSTEE_DATA_REPORT_RUN', {
        documentType: 'TRUSTEE_DATA_REPORT_RUN',
        runId: RUN_ID,
        startedAt: '2026-11-17T10:00:00.000Z',
      });

      await RunTrusteeDataReport.failRun(context, RUN_ID, 'redelivered page');

      expect(await reportRepo.readRun(RUN_ID)).toEqual(completed);
      expect(reportRepo.rowsFor(RUN_ID)).toEqual(rows);
      expect(lockRepo.holder()).toBeUndefined();
    });

    test('should leave an already failed run as it was', async () => {
      const failed: TrusteeDataReportRun = {
        ...queuedRun(),
        status: 'failed',
        finishedAt: '2026-11-17T11:00:00.000Z',
        failureMessage: 'first failure',
      };
      await reportRepo.upsertRun(failed);

      await RunTrusteeDataReport.failRun(context, RUN_ID, 'second failure');

      expect(await reportRepo.readRun(RUN_ID)).toEqual(failed);
    });

    test('should never remove the run document while failing it', async () => {
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      await RunTrusteeDataReport.processPage(context, RUN_ID, null, 2);
      const deleteRun = vi.spyOn(reportRepo, 'deleteRun');

      await RunTrusteeDataReport.failRun(context, RUN_ID, 'TOD query failed');

      expect(deleteRun).not.toHaveBeenCalled();
      expect((await reportRepo.readRun(RUN_ID))?.status).toBe('failed');
      expect(reportRepo.rowsFor(RUN_ID)).toEqual([]);
    });

    test('should mark the run failed, drop its rows, release the lock and keep the previous run', async () => {
      await reportRepo.upsertRun({
        ...queuedRun('run-old'),
        status: 'completed',
        finishedAt: '2026-11-16T10:00:00.000Z',
      });
      reportRepo.seedRows('run-old', [{ kind: 'tod-only', todIds: ['1'], trusteeName: 'A' }]);
      await RunTrusteeDataReport.startRun(context, RUN_ID);
      await RunTrusteeDataReport.processPage(context, RUN_ID, null, 2);

      await RunTrusteeDataReport.failRun(context, RUN_ID, 'TOD query failed');

      expect(await reportRepo.readRun(RUN_ID)).toEqual(
        expect.objectContaining({
          status: 'failed',
          failureMessage: 'TOD query failed',
          finishedAt: expect.any(String),
        }),
      );
      expect(reportRepo.rowsFor(RUN_ID)).toEqual([]);
      expect(lockRepo.holder()).toBeUndefined();
      expect(await reportRepo.readLatestCompletedRun()).toEqual(
        expect.objectContaining({ runId: 'run-old' }),
      );
      expect(reportRepo.rowsFor('run-old')).toHaveLength(1);
    });

    test('should not release a lock held by a different run', async () => {
      lockRepo.docs.set('TRUSTEE_DATA_REPORT_RUN', {
        documentType: 'TRUSTEE_DATA_REPORT_RUN',
        runId: 'someone-else',
        startedAt: '2026-11-17T12:00:00.000Z',
      });

      await RunTrusteeDataReport.failRun(context, RUN_ID, 'lost the lock');

      expect(lockRepo.holder()).toBe('someone-else');
    });
  });
});
