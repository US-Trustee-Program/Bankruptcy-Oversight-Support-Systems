import { describe, test, expect, vi, beforeEach } from 'vitest';
import HealSentinelCaseAppointmentsUseCase from './heal-sentinel-case-appointments';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import factory from '../../factory';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import { GatewayTimeoutError } from '../../common-errors/gateway-timeout';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { ApplicationContext } from '../../adapters/types/basic';
import { CaseAppointment } from '@common/cams/trustee-appointments';
import { TrusteeProfessionalId } from './trustee-professional-ids.types';
import { SENTINEL_TRUSTEE_ID } from '../cases/sentinel-trustee';

type SentinelAppointment = CaseAppointment & {
  _id: string;
  reason?: string;
  acmsProfessionalId?: string;
};

const makeSentinel = (overrides: Partial<SentinelAppointment> = {}): SentinelAppointment =>
  ({
    id: `sentinel-${overrides.caseId ?? '001'}`,
    _id: 'mongo-1',
    caseId: '081-25-00001',
    trusteeId: SENTINEL_TRUSTEE_ID,
    assignedOn: '2025-01-01T00:00:00.000Z',
    appointedDate: '2025-01-01',
    dateFiled: '2024-06-01',
    chapter: '7',
    courtDivisionCode: '081',
    reason: 'trustee-not-found',
    acmsProfessionalId: 'NY-00063',
    ...overrides,
  }) as SentinelAppointment;

const makeProfessionalId = (
  overrides: Partial<TrusteeProfessionalId> = {},
): TrusteeProfessionalId =>
  ({
    id: 'prof-id-1',
    documentType: 'TRUSTEE_PROFESSIONAL_ID',
    camsTrusteeId: 'trustee-resolved',
    acmsProfessionalId: 'NY-00063',
    createdOn: '2025-01-01T00:00:00.000Z',
    updatedOn: '2025-01-01T00:00:00.000Z',
    ...overrides,
  }) as TrusteeProfessionalId;

// A case appointment already in the case partition, as getByCaseId returns it.
const makeExistingAppointment = (overrides: Partial<CaseAppointment> = {}): CaseAppointment => ({
  id: 'sync-written',
  caseId: '081-25-00001',
  trusteeId: 'trustee-resolved',
  assignedOn: '2025-01-01',
  createdOn: '2026-07-02T00:00:00.000Z',
  createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
  updatedOn: '2026-07-02T00:00:00.000Z',
  updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
  ...overrides,
});

describe('HealSentinelCaseAppointmentsUseCase', () => {
  let context: ApplicationContext;
  let useCase: HealSentinelCaseAppointmentsUseCase;
  let mockFindSentinelAppointments: ReturnType<typeof vi.fn>;
  let mockFindAll: ReturnType<typeof vi.fn>;
  let mockHasConflictByAcmsProfessionalId: ReturnType<typeof vi.fn>;
  let mockUpsert: ReturnType<typeof vi.fn>;
  let mockDelete: ReturnType<typeof vi.fn>;
  let mockGetByCaseId: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();

    mockFindSentinelAppointments = vi.fn().mockResolvedValue([]);
    mockFindAll = vi.fn().mockResolvedValue([]);
    mockHasConflictByAcmsProfessionalId = vi.fn().mockResolvedValue(false);
    mockUpsert = vi.fn().mockResolvedValue({});
    mockDelete = vi.fn().mockResolvedValue(undefined);
    mockGetByCaseId = vi.fn().mockResolvedValue([]);

    vi.spyOn(factory, 'getTrusteeCaseAppointmentsRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        findSentinelAppointments: mockFindSentinelAppointments,
        upsert: mockUpsert,
        delete: mockDelete,
        getByCaseId: mockGetByCaseId,
      }),
    );
    vi.spyOn(factory, 'getTrusteeProfessionalIdsRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        findAll: mockFindAll,
        hasConflictByAcmsProfessionalId: mockHasConflictByAcmsProfessionalId,
      }),
    );

    useCase = new HealSentinelCaseAppointmentsUseCase(context);
  });

  test('heals a matched sentinel: upserts the resolved appointment then deletes the sentinel', async () => {
    const sentinel = makeSentinel();
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);

    const result = await useCase.healPage(null, 25);

    expect(mockUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        caseId: sentinel.caseId,
        trusteeId: 'trustee-resolved',
        assignedOn: sentinel.assignedOn,
        appointedDate: sentinel.appointedDate,
        dateFiled: sentinel.dateFiled,
        chapter: sentinel.chapter,
        courtDivisionCode: sentinel.courtDivisionCode,
      }),
    );
    expect(mockUpsert.mock.calls[0][0]).not.toHaveProperty('reason');
    expect(mockUpsert.mock.calls[0][0]).not.toHaveProperty('acmsProfessionalId');
    expect(mockUpsert.mock.calls[0][0]).not.toHaveProperty('_id');
    expect(mockUpsert.mock.calls[0][0]).not.toHaveProperty('id');
    expect(mockDelete).toHaveBeenCalledWith(expect.objectContaining({ id: sentinel.id }));
    const upsertOrder = mockUpsert.mock.invocationCallOrder[0];
    const deleteOrder = mockDelete.mock.invocationCallOrder[0];
    expect(upsertOrder).toBeLessThan(deleteOrder);
    expect(result).toEqual({
      documentsWritten: 1,
      documentsFailed: 0,
      pageSize: 1,
      nextLastId: sentinel._id,
    });
  });

  test('preserves unassignedOn, closedDate, and reopenedDate from a sentinel that represents an already-closed/reopened case', async () => {
    // migrate-case-appointments populates these straight off ACMS's historical record,
    // uncorrelated with why a row became a sentinel (that only depends on whether the
    // professional ID resolved) — so a sentinel can genuinely carry a closed/reopened case's
    // history. upsert() is a full replaceOne with no merge, so an allow-list that omitted these
    // would silently discard them and (since caseStatus derives from closedDate inside upsert())
    // misreport a closed case as 'OPEN' after healing.
    const sentinel = makeSentinel({
      unassignedOn: '2025-03-01T00:00:00.000Z',
      closedDate: '2025-03-01',
      reopenedDate: '2025-04-01',
    });
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);

    await useCase.healPage(null, 25);

    expect(mockUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        unassignedOn: '2025-03-01T00:00:00.000Z',
        closedDate: '2025-03-01',
        reopenedDate: '2025-04-01',
      }),
    );
  });

  test('never overwrites a sync-written row: an existing appointment with the same natural key is left unchanged and the sentinel deleted', async () => {
    // upsert() is a full replaceOne, so writing the sentinel over a row the sync already wrote
    // would replace its checks, court fields and disposition with the sentinel's July data.
    const sentinel = makeSentinel();
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);
    mockGetByCaseId.mockResolvedValue([
      makeExistingAppointment({ assignedOn: sentinel.assignedOn }),
    ]);

    const result = await useCase.healPage(null, 25);

    expect(mockGetByCaseId).toHaveBeenCalledWith(sentinel.caseId);
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledWith(expect.objectContaining({ id: sentinel.id }));
    expect(result.documentsWritten).toBe(1);
  });

  // Sentinels carry a full timestamp ('2025-01-01T00:00:00.000Z'); the same court appointment
  // written by the sync is matched by calendar day, whatever its time part.
  test.each([
    ['a date-only assignedOn', '2025-01-01'],
    ['a different time on the same day', '2025-01-01T15:00:00.000Z'],
  ])('treats a sync row with %s as the same appointment', async (_label, assignedOn) => {
    const sentinel = makeSentinel();
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);
    mockGetByCaseId.mockResolvedValue([makeExistingAppointment({ assignedOn })]);

    await useCase.healPage(null, 25);

    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledWith(expect.objectContaining({ id: sentinel.id }));
  });

  test.each([
    ['a different trustee', { trusteeId: 'trustee-other' }],
    ['a different assignedOn', { assignedOn: '2024-01-01T00:00:00.000Z' }],
  ])(
    'heals normally when the case has an appointment for %s (not the same natural key)',
    async (_label, override) => {
      const sentinel = makeSentinel();
      mockFindSentinelAppointments.mockResolvedValue([sentinel]);
      mockFindAll.mockResolvedValue([makeProfessionalId()]);
      mockGetByCaseId.mockResolvedValue([
        makeExistingAppointment({ id: 'other', assignedOn: sentinel.assignedOn, ...override }),
      ]);

      await useCase.healPage(null, 25);

      expect(mockUpsert).toHaveBeenCalledWith(
        expect.objectContaining({ trusteeId: 'trustee-resolved' }),
      );
      expect(mockDelete).toHaveBeenCalledWith(expect.objectContaining({ id: sentinel.id }));
    },
  );

  test('no match: leaves the sentinel in place, does not upsert or delete, but still advances the cursor', async () => {
    const sentinel = makeSentinel();
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([]);

    const result = await useCase.healPage(null, 25);

    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(result).toEqual({
      documentsWritten: 0,
      documentsFailed: 0,
      pageSize: 1,
      nextLastId: sentinel._id,
    });
  });

  // findAll never surfaces a 'conflict'-disposition record (see isRealLink), so
  // this ACMS ID's conflict looks identical to "never linked" without the separate
  // hasConflictByAcmsProfessionalId check - a conflicted sentinel would otherwise retry forever
  // with the same generic log message as an ordinary unresolved one.
  test('conflict record exists for this ACMS ID: leaves the sentinel in place and logs it distinctly from an ordinary no-match', async () => {
    const sentinel = makeSentinel();
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([]);
    mockHasConflictByAcmsProfessionalId.mockResolvedValue(true);
    const warnSpy = vi.spyOn(context.logger, 'warn');

    const result = await useCase.healPage(null, 25);

    expect(mockHasConflictByAcmsProfessionalId).toHaveBeenCalledWith(sentinel.acmsProfessionalId);
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('data-integrity conflict'),
    );
    expect(result.documentsWritten).toBe(0);
  });

  test('no match, no conflict: checks for a conflict record, finds none, and logs no warning', async () => {
    const sentinel = makeSentinel();
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([]);
    mockHasConflictByAcmsProfessionalId.mockResolvedValue(false);
    const warnSpy = vi.spyOn(context.logger, 'warn');

    await useCase.healPage(null, 25);

    expect(mockHasConflictByAcmsProfessionalId).toHaveBeenCalledWith(sentinel.acmsProfessionalId);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('ambiguous match (more than one professional-id record): leaves the sentinel in place', async () => {
    const sentinel = makeSentinel();
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);
    mockFindAll.mockResolvedValue([
      makeProfessionalId({ id: 'prof-id-1', camsTrusteeId: 'trustee-a' }),
      makeProfessionalId({ id: 'prof-id-2', camsTrusteeId: 'trustee-b' }),
    ]);

    const result = await useCase.healPage(null, 25);

    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(result.documentsWritten).toBe(0);
  });

  test('missing acmsProfessionalId on the sentinel: leaves the sentinel in place', async () => {
    const sentinel = makeSentinel({ acmsProfessionalId: undefined });
    mockFindSentinelAppointments.mockResolvedValue([sentinel]);

    const result = await useCase.healPage(null, 25);

    expect(mockHasConflictByAcmsProfessionalId).not.toHaveBeenCalled();
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(result.documentsWritten).toBe(0);
  });

  test('a failed upsert leaves the sentinel untouched, counts as a failure without aborting the page, and still advances the cursor past it', async () => {
    const sentinelA = makeSentinel({ id: 'sentinel-a', _id: 'mongo-a', caseId: '081-25-00001' });
    const sentinelB = makeSentinel({ id: 'sentinel-b', _id: 'mongo-b', caseId: '081-25-00002' });
    mockFindSentinelAppointments.mockResolvedValue([sentinelA, sentinelB]);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);
    mockUpsert.mockRejectedValueOnce(new Error('upsert failed')).mockResolvedValue({});

    const result = await useCase.healPage(null, 25);

    expect(mockDelete).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'sentinel-a' }));
    expect(mockDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'sentinel-b' }));
    expect(result.documentsWritten).toBe(1);
    expect(result.documentsFailed).toBe(1);
    expect(result.nextLastId).toBe('mongo-b');
  });

  test('a rate-limit error mid-page rethrows instead of being counted as a per-record failure', async () => {
    const sentinelA = makeSentinel({ id: 'sentinel-a', _id: 'mongo-a', caseId: '081-25-00001' });
    const sentinelB = makeSentinel({ id: 'sentinel-b', _id: 'mongo-b', caseId: '081-25-00002' });
    mockFindSentinelAppointments.mockResolvedValue([sentinelA, sentinelB]);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);
    const tooManyError = new TooManyRequestsError('HEAL-SENTINEL-CASE-APPOINTMENTS-USE-CASE');
    mockUpsert.mockRejectedValueOnce(tooManyError).mockResolvedValue({});

    await expect(useCase.healPage(null, 25)).rejects.toThrow(tooManyError);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  test('a gateway-timeout error mid-page rethrows instead of being counted as a per-record failure', async () => {
    const sentinelA = makeSentinel({ id: 'sentinel-a', _id: 'mongo-a', caseId: '081-25-00001' });
    const sentinelB = makeSentinel({ id: 'sentinel-b', _id: 'mongo-b', caseId: '081-25-00002' });
    mockFindSentinelAppointments.mockResolvedValue([sentinelA, sentinelB]);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);
    const timeoutError = new GatewayTimeoutError('TRUSTEE-CASE-APPOINTMENTS-MONGO-REPOSITORY', {
      message: 'Query failed. Search request timed out.',
    });
    mockDelete.mockRejectedValueOnce(timeoutError).mockResolvedValue(undefined);

    await expect(useCase.healPage(null, 25)).rejects.toThrow(timeoutError);
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  test('heals and counts every resolvable row on a full page, advancing the cursor to the last one', async () => {
    const sentinels = Array.from({ length: 25 }, (_, i) =>
      makeSentinel({
        id: `sentinel-${i}`,
        _id: `mongo-${String(i).padStart(2, '0')}`,
        caseId: `081-25-${String(i).padStart(5, '0')}`,
      }),
    );
    mockFindSentinelAppointments.mockResolvedValue(sentinels);
    mockFindAll.mockResolvedValue([makeProfessionalId()]);

    const result = await useCase.healPage(null, 25);

    expect(mockUpsert).toHaveBeenCalledTimes(25);
    expect(result).toMatchObject({
      documentsWritten: 25,
      pageSize: 25,
      nextLastId: 'mongo-24',
    });
  });

  test('an empty page (no sentinels left) returns all zeros and a null cursor', async () => {
    mockFindSentinelAppointments.mockResolvedValue([]);

    const result = await useCase.healPage(null, 25);

    expect(mockFindAll).not.toHaveBeenCalled();
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(result).toEqual({
      documentsWritten: 0,
      documentsFailed: 0,
      pageSize: 0,
      nextLastId: null,
    });
  });

  test('queries findSentinelAppointments with the given cursor and page size', async () => {
    await useCase.healPage('mongo-1', 25);

    expect(mockFindSentinelAppointments).toHaveBeenCalledWith('mongo-1', 25);
  });

  describe('professional-id resolution cache', () => {
    test('loads the professional ids once and reuses them across pages and sentinels', async () => {
      mockFindAll.mockResolvedValue([makeProfessionalId()]);
      mockFindSentinelAppointments.mockResolvedValue([
        makeSentinel({ id: 'a', _id: 'mongo-a', caseId: '081-25-00001' }),
        makeSentinel({ id: 'b', _id: 'mongo-b', caseId: '081-25-00002' }),
      ]);

      await useCase.healPage(null, 25);
      await useCase.healPage('mongo-b', 25);

      expect(mockFindAll).toHaveBeenCalledTimes(1);
    });

    test('a failed mapping load fails the page once instead of failing every sentinel', async () => {
      const loadError = new Error('mapping unavailable');
      mockFindAll.mockRejectedValue(loadError);
      mockFindSentinelAppointments.mockResolvedValue([
        makeSentinel({ id: 'a', _id: 'mongo-a', caseId: '081-25-00001' }),
        makeSentinel({ id: 'b', _id: 'mongo-b', caseId: '081-25-00002' }),
      ]);

      await expect(useCase.healPage(null, 25)).rejects.toThrow(loadError);

      expect(mockFindAll).toHaveBeenCalledTimes(1);
      expect(mockUpsert).not.toHaveBeenCalled();
      expect(mockDelete).not.toHaveBeenCalled();
    });

    test('does not load the professional ids when the page is empty', async () => {
      await useCase.healPage(null, 25);

      expect(mockFindAll).not.toHaveBeenCalled();
    });

    test('resolves each sentinel by its own acmsProfessionalId', async () => {
      mockFindAll.mockResolvedValue([
        makeProfessionalId({ acmsProfessionalId: 'NY-00001', camsTrusteeId: 'trustee-one' }),
        makeProfessionalId({ acmsProfessionalId: 'NY-00002', camsTrusteeId: 'trustee-two' }),
      ]);
      mockFindSentinelAppointments.mockResolvedValue([
        makeSentinel({
          id: 'a',
          _id: 'mongo-a',
          caseId: '081-25-00001',
          acmsProfessionalId: 'NY-00002',
        }),
      ]);

      await useCase.healPage(null, 25);

      expect(mockUpsert).toHaveBeenCalledWith(
        expect.objectContaining({ trusteeId: 'trustee-two' }),
      );
    });

    test('checks for a conflict once per ACMS id and warns once, however many sentinels share it', async () => {
      mockHasConflictByAcmsProfessionalId.mockResolvedValue(true);
      mockFindSentinelAppointments.mockResolvedValue([
        makeSentinel({ id: 'a', _id: 'mongo-a', caseId: '081-25-00001' }),
        makeSentinel({ id: 'b', _id: 'mongo-b', caseId: '081-25-00002' }),
      ]);
      const warnSpy = vi.spyOn(context.logger, 'warn');

      await useCase.healPage(null, 25);
      await useCase.healPage('mongo-b', 25);

      expect(mockHasConflictByAcmsProfessionalId).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    test('loads the professional ids once for unmapped sentinels, with one conflict check per distinct ACMS id', async () => {
      mockFindSentinelAppointments.mockResolvedValue([
        makeSentinel({ id: 'a', _id: 'mongo-a', acmsProfessionalId: 'NY-00001' }),
        makeSentinel({ id: 'b', _id: 'mongo-b', acmsProfessionalId: 'NY-00002' }),
      ]);

      await useCase.healPage(null, 25);

      expect(mockHasConflictByAcmsProfessionalId).toHaveBeenCalledTimes(2);
      expect(mockFindAll).toHaveBeenCalledTimes(1);
    });
  });
});
