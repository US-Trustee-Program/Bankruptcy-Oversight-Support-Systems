import { vi, describe, test, expect, beforeEach, Mock } from 'vitest';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { TrusteeMatchVerificationUseCase } from './trustee-match-verification.use-case';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { TrusteeMatchVerification } from '@common/cams/trustee-match-verification';
import { NotFoundError } from '../../common-errors/not-found-error';
import { CamsError } from '../../common-errors/cams-error';
import factory from '../../factory';
import {
  ObservabilityGateway,
  SurrogateAppointment,
  TrusteeAppointmentVerificationRepository,
} from '../../use-cases/gateways.types';
import { getCamsUserReference } from '@common/cams/session';
import { CamsUserReference } from '@common/cams/users';
import { CourtsUseCase } from '../courts/courts';
import CaseManagement from '../cases/case-management';
import { TrusteeVerificationRemapMessage } from '@common/cams/dataflow-events';
import MockData from '@common/cams/test-utilities/mock-data';
import { Trustee } from '@common/cams/trustees';

/** A fresh MockMongoRepository with the given methods overridden by mocks. */
function mockRepo<T extends object>(overrides: T) {
  return Object.assign(new MockMongoRepository(), overrides);
}

describe('TrusteeMatchVerificationUseCase', () => {
  let context: ApplicationContext;
  let useCase: TrusteeMatchVerificationUseCase;

  const alice = MockData.getTrusteeMatchCandidate({ trusteeId: 'trustee-a', name: 'Alice' });
  const bob = MockData.getTrusteeMatchCandidate(
    { trusteeId: 'trustee-b', name: 'Bob' },
    {
      doesNameMatch: { pass: true, quality: 'exact' },
      doesAddressMatch: { pass: true, quality: 'moderate', points: 3 },
    },
  );

  const sampleVerification: TrusteeMatchVerification = {
    id: 'verification-1',
    documentType: 'TRUSTEE_MATCH_VERIFICATION',
    caseId: 'case-001',
    courtId: '081',
    sourceTrustee: { fullName: 'John Doe' },
    mismatchReason: 'ambiguous',
    source: 'DXTR',
    // Alice ranks first (more address points); Bob second.
    findings: MockData.getTrusteeMatchFindings({
      candidates: [alice, bob],
    }),
    taskType: 'trustee-match',
    status: 'pending',
    createdOn: '2025-01-01T00:00:00.000Z',
    updatedOn: '2025-01-01T00:00:00.000Z',
    updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
    taskDate: '2025-01-01T00:00:00.000Z',
    fingerprint: 'fp-abc123',
    variant: '{"firstName":"john","lastName":"doe"}',
  };

  const courtFields081 = { courtId: '081', courtDivisionCode: '081', chapter: '7' as const };

  let mockFindById: ReturnType<typeof vi.fn>;
  let mockUpdateIfPending: ReturnType<typeof vi.fn>;
  let mockFindVariationByFingerprint: ReturnType<typeof vi.fn>;
  let mockCreateVariation: ReturnType<typeof vi.fn>;
  let mockQueueTrusteeVerificationRemap: Mock<
    (message: TrusteeVerificationRemapMessage) => Promise<void>
  >;
  let mockCompleteTrace: ObservabilityGateway['completeTrace'];
  let mockGetSurrogatesByFingerprints: ReturnType<typeof vi.fn>;
  let mockGetTrusteeAppointments: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    mockCompleteTrace = vi.fn();
    vi.spyOn(context.observability, 'completeTrace').mockImplementation(mockCompleteTrace);
    useCase = new TrusteeMatchVerificationUseCase();

    mockFindById = vi.fn().mockResolvedValue(sampleVerification);
    mockUpdateIfPending = vi.fn().mockResolvedValue(true);
    mockFindVariationByFingerprint = vi.fn().mockResolvedValue([]);
    mockCreateVariation = vi.fn().mockResolvedValue({});
    mockQueueTrusteeVerificationRemap = vi.fn().mockResolvedValue(undefined);
    mockGetSurrogatesByFingerprints = vi.fn().mockResolvedValue([]);
    mockGetTrusteeAppointments = vi.fn().mockResolvedValue([]);

    vi.spyOn(factory, 'getTrusteeCaseAppointmentsRepository').mockReturnValue(
      mockRepo({
        getSurrogatesByFingerprints: mockGetSurrogatesByFingerprints,
      }),
    );
    vi.spyOn(factory, 'getTrusteeAppointmentsRepository').mockReturnValue(
      mockRepo({
        getTrusteeAppointments: mockGetTrusteeAppointments,
      }),
    );
    vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
      mockRepo({
        findById: mockFindById,
        updateIfPending: mockUpdateIfPending,
      }),
    );
    vi.spyOn(factory, 'getTrusteeVariationRepository').mockReturnValue(
      mockRepo({
        findByFingerprint: mockFindVariationByFingerprint,
        createVariation: mockCreateVariation,
      }),
    );
    vi.spyOn(factory, 'getApiToDataflowsGateway').mockReturnValue({
      queueTrusteeVerificationRemap: mockQueueTrusteeVerificationRemap,
      queueCaseAssignmentEvent: vi.fn(),
      queueCaseReload: vi.fn(),
      queueTrusteeChangeNotification: vi.fn(),
      queueTrusteeDataReportStart: vi.fn(),
    });
  });

  describe('getVerifications', () => {
    let mockSearch: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      mockSearch = vi.fn().mockResolvedValue([sampleVerification]);
      vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
        mockRepo({
          findById: mockFindById,
          updateIfPending: mockUpdateIfPending,
          search: mockSearch,
        }),
      );
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([]);
    });

    test.each([
      {
        name: 'defaults to pending status when no statusParam provided',
        statusParam: undefined,
        expectedStatus: ['pending'],
      },
      {
        name: 'parses comma-separated statuses from statusParam',
        statusParam: 'pending,approved',
        expectedStatus: ['pending', 'approved'],
      },
      {
        name: 'filters out rejected from statusParam since it is no longer a valid status',
        statusParam: 'approved,rejected',
        expectedStatus: ['approved'],
      },
      {
        name: 'drops rejected but keeps pending and approved when all three are selected (default UI filter state)',
        statusParam: 'pending,approved,rejected',
        expectedStatus: ['pending', 'approved'],
      },
    ])('$name', async ({ statusParam, expectedStatus }) => {
      await useCase.getVerifications(context, { statusParam });

      expect(mockSearch).toHaveBeenCalledWith({ status: expectedStatus });
    });

    test('returns no results without querying when statusParam is entirely invalid statuses', async () => {
      const result = await useCase.getVerifications(context, { statusParam: 'rejected' });

      expect(result).toEqual([]);
      expect(mockSearch).not.toHaveBeenCalled();
    });

    test('returns data from repository', async () => {
      const result = await useCase.getVerifications(context, {});

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('verification-1');
    });

    test('resolves courtName with division name when a matching court is found by divisionCode', async () => {
      mockSearch.mockResolvedValue([
        { ...sampleVerification, caseId: '081-24-12345', courtId: '081' },
      ]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([
        {
          officeName: 'Office',
          officeCode: '081',
          courtId: '081',
          courtName: 'Test Court',
          courtDivisionCode: '081',
          courtDivisionName: 'Test Division',
          groupDesignator: 'NY',
          regionId: '1',
          regionName: 'Region 1',
        },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].courtName).toBe('Test Court - Test Division');
    });

    test('resolves courtName without a division suffix when courtDivisionName is empty', async () => {
      mockSearch.mockResolvedValue([
        { ...sampleVerification, caseId: '081-24-12345', courtId: '081' },
      ]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([
        {
          officeName: 'Office',
          officeCode: '081',
          courtId: '081',
          courtName: 'Test Court',
          courtDivisionCode: '081',
          courtDivisionName: '',
          groupDesignator: 'NY',
          regionId: '1',
          regionName: 'Region 1',
        },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].courtName).toBe('Test Court');
    });

    test('falls back to matching by courtId when caseId cannot be parsed into division parts', async () => {
      mockSearch.mockResolvedValue([
        { ...sampleVerification, caseId: 'not-a-valid-case-id', courtId: '081' },
      ]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([
        {
          officeName: 'Office',
          officeCode: '081',
          courtId: '081',
          courtName: 'Test Court',
          courtDivisionCode: '999',
          courtDivisionName: 'Other Division',
          groupDesignator: 'NY',
          regionId: '1',
          regionName: 'Region 1',
        },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].courtName).toBe('Test Court - Other Division');
    });

    test('falls back to verification.courtName when caseId parses but no court matches by division or courtId', async () => {
      mockSearch.mockResolvedValue([
        { ...sampleVerification, caseId: '081-24-12345', courtId: '081', courtName: undefined },
      ]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([
        {
          officeName: 'Office',
          officeCode: '999',
          courtId: '999',
          courtName: 'Unrelated Court',
          courtDivisionCode: '999',
          courtDivisionName: 'Unrelated Division',
          groupDesignator: 'NY',
          regionId: '1',
          regionName: 'Region 1',
        },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].courtName).toBeUndefined();
    });

    test('resolves courtName by courtId alone when caseId is absent (caseless task)', async () => {
      mockSearch.mockResolvedValue([{ ...sampleVerification, caseId: undefined, courtId: '081' }]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([
        {
          officeName: 'Office',
          officeCode: '081',
          courtId: '081',
          courtName: 'Test Court',
          courtDivisionCode: '081',
          courtDivisionName: 'Test Division',
          groupDesignator: 'NY',
          regionId: '1',
          regionName: 'Region 1',
        },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].courtName).toBe('Test Court - Test Division');
    });

    test('resolves courtName to undefined when both caseId and courtId are absent or unmatched', async () => {
      mockSearch.mockResolvedValue([
        { ...sampleVerification, caseId: undefined, courtId: undefined, courtName: undefined },
      ]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([
        {
          officeName: 'Office',
          officeCode: '999',
          courtId: '999',
          courtName: 'Unrelated Court',
          courtDivisionCode: '999',
          courtDivisionName: 'Unrelated Division',
          groupDesignator: 'NY',
          regionId: '1',
          regionName: 'Region 1',
        },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].courtName).toBeUndefined();
    });

    test('computes affectedCaseCount/affectedCaseIds from surrogate rows sharing the fingerprint', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true },
        { caseId: 'case-002', trusteeId: 'fp-abc123', isSurrogate: true },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledWith(['fp-abc123']);
      expect(result[0].affectedCaseCount).toBe(2);
      expect(result[0].affectedCaseIds).toEqual(['case-001', 'case-002']);
    });

    test('counts a case once when it holds more than one placeholder for the same fingerprint', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true, assignedOn: '2026-01-01' },
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true, assignedOn: '2026-03-01' },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].affectedCaseCount).toBe(1);
      expect(result[0].affectedCaseIds).toEqual(['case-001']);
    });

    test('counts each case once per fingerprint across cases, keeping separate cases distinct', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true, assignedOn: '2026-01-01' },
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true, assignedOn: '2026-03-01' },
        { caseId: 'case-002', trusteeId: 'fp-abc123', isSurrogate: true, assignedOn: '2026-01-01' },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].affectedCaseCount).toBe(2);
      expect(result[0].affectedCaseIds).toEqual(['case-001', 'case-002']);
    });

    test('returns affectedCaseCount of 0 and an empty affectedCaseIds when no surrogate cases remain', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].affectedCaseCount).toBe(0);
      expect(result[0].affectedCaseIds).toEqual([]);
    });

    test('computes affectedCaseCount/affectedCaseIds from affectedCaseIds when present, without querying live surrogates', async () => {
      mockSearch.mockResolvedValue([
        {
          ...sampleVerification,
          status: 'approved',
          affectedCaseIds: ['case-a', 'case-b', 'case-c'],
        },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(result[0].affectedCaseCount).toBe(3);
      expect(result[0].affectedCaseIds).toEqual(['case-a', 'case-b', 'case-c']);
      expect(mockGetSurrogatesByFingerprints).not.toHaveBeenCalled();
    });

    test('only queries live surrogates for rows without an affectedCaseIds snapshot, in a mixed page', async () => {
      mockSearch.mockResolvedValue([
        { ...sampleVerification, status: 'approved', affectedCaseIds: ['case-a'] },
        {
          ...sampleVerification,
          id: 'verification-2',
          fingerprint: 'fp-xyz789',
          status: 'pending',
        },
      ]);
      mockGetSurrogatesByFingerprints.mockResolvedValue([
        { caseId: 'case-live-1', trusteeId: 'fp-xyz789', isSurrogate: true },
      ]);

      const result = await useCase.getVerifications(context, {});

      expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledWith(['fp-xyz789']);
      expect(result[0].affectedCaseCount).toBe(1);
      expect(result[1].affectedCaseCount).toBe(1);
    });

    test('batches all fingerprints in a page into a single query instead of one per row', async () => {
      mockSearch.mockResolvedValue([
        sampleVerification,
        {
          ...sampleVerification,
          id: 'verification-2',
          caseId: 'case-002',
          fingerprint: 'fp-xyz789',
        },
      ]);
      mockGetSurrogatesByFingerprints.mockResolvedValue([]);

      await useCase.getVerifications(context, {});

      expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledTimes(1);
      expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledWith(['fp-abc123', 'fp-xyz789']);
    });

    test('rethrows via getCamsError when the repository search fails', async () => {
      mockSearch.mockRejectedValue(new Error('db unavailable'));

      await expect(useCase.getVerifications(context, {})).rejects.toMatchObject({
        isCamsError: true,
        module: 'TRUSTEE-MATCH-VERIFICATION-USE-CASE',
        originalError: expect.stringContaining('db unavailable'),
      });
    });

    test('rethrows via getCamsError when resolving courts fails', async () => {
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockRejectedValue(new Error('courts down'));

      await expect(useCase.getVerifications(context, {})).rejects.toMatchObject({
        isCamsError: true,
        module: 'TRUSTEE-MATCH-VERIFICATION-USE-CASE',
        originalError: expect.stringContaining('courts down'),
      });
    });
  });

  describe('approveVerification', () => {
    let mockTrusteeRead: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      mockTrusteeRead = vi
        .fn()
        .mockImplementation((trusteeId: string) =>
          Promise.resolve(MockData.getTrustee({ trusteeId, name: 'New Trustee' })),
        );
      vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
        mockRepo({ read: mockTrusteeRead }),
      );
    });

    test('happy path: writes TRUSTEE_VARIATION, marks approved, enqueues remap message', async () => {
      await useCase.approveVerification(context, 'verification-1', 'trustee-new');

      expect(mockFindById).toHaveBeenCalledWith('verification-1');
      expect(mockTrusteeRead).toHaveBeenCalledWith('trustee-new');
      expect(mockFindVariationByFingerprint).toHaveBeenCalledWith('fp-abc123');
      expect(mockCreateVariation).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'TRUSTEE_VARIATION',
          fingerprint: 'fp-abc123',
          variant: '{"firstName":"john","lastName":"doe"}',
          trusteeId: 'trustee-new',
        }),
      );
      expect(mockUpdateIfPending).toHaveBeenCalledWith(
        'verification-1',
        expect.objectContaining({
          status: 'approved',
          resolvedTrusteeId: 'trustee-new',
          resolvedTrusteeName: 'New Trustee',
          remap: { status: 'pending' },
          updatedBy: expect.objectContaining({ id: expect.any(String) }),
          updatedOn: expect.any(String),
        }),
      );
      expect(mockQueueTrusteeVerificationRemap).toHaveBeenCalledWith({
        fingerprint: 'fp-abc123',
        resolvedTrusteeId: 'trustee-new',
        resolvedTrusteeName: 'New Trustee',
        verificationId: 'verification-1',
      });
    });

    test('rejects approval when resolvedTrusteeId does not exist, before any write', async () => {
      mockTrusteeRead.mockRejectedValue(new Error('Trustee with ID trustee-new not found.'));

      await expect(
        useCase.approveVerification(context, 'verification-1', 'trustee-new'),
      ).rejects.toThrow();

      expect(mockUpdateIfPending).not.toHaveBeenCalled();
      expect(mockCreateVariation).not.toHaveBeenCalled();
      expect(mockQueueTrusteeVerificationRemap).not.toHaveBeenCalled();
    });

    test("stores the trustee record's own name, not a client-supplied one", async () => {
      mockTrusteeRead.mockResolvedValue(
        MockData.getTrustee({ trusteeId: 'trustee-new', name: 'Authoritative Name' }),
      );

      await useCase.approveVerification(context, 'verification-1', 'trustee-new');

      expect(mockUpdateIfPending).toHaveBeenCalledWith(
        'verification-1',
        expect.objectContaining({ resolvedTrusteeName: 'Authoritative Name' }),
      );
    });

    test('does not create a TRUSTEE_VARIATION when the bucket already has this exact variant', async () => {
      mockFindVariationByFingerprint.mockResolvedValue([
        {
          id: 'variation-1',
          documentType: 'TRUSTEE_VARIATION',
          fingerprint: 'fp-abc123',
          variant: '{"firstName":"john","lastName":"doe"}',
          trusteeId: 'trustee-new',
        },
      ]);

      await useCase.approveVerification(context, 'verification-1', 'trustee-new');

      expect(mockCreateVariation).not.toHaveBeenCalled();
    });

    test('creates a TRUSTEE_VARIATION when the bucket only has a different variant (fingerprint collision)', async () => {
      mockFindVariationByFingerprint.mockResolvedValue([
        {
          id: 'variation-1',
          documentType: 'TRUSTEE_VARIATION',
          fingerprint: 'fp-abc123',
          variant: '{"firstName":"jane","lastName":"doe"}',
          trusteeId: 'trustee-other',
        },
      ]);

      await useCase.approveVerification(context, 'verification-1', 'trustee-new');

      expect(mockCreateVariation).toHaveBeenCalledWith(
        expect.objectContaining({ variant: '{"firstName":"john","lastName":"doe"}' }),
      );
    });

    test('emits TrusteeMatchVerificationResolved telemetry with wasPreselectedConfirmed=true when preselected trustee is approved', async () => {
      await useCase.approveVerification(context, 'verification-1', 'trustee-a');

      expect(mockCompleteTrace).toHaveBeenCalledWith(
        expect.anything(),
        'TrusteeMatchVerificationResolved',
        expect.objectContaining({
          success: true,
          properties: expect.objectContaining({
            action: 'approve',
            caseId: 'case-001',
            mismatchReason: 'ambiguous',
            wasPreselectedConfirmed: 'true',
            resolutionPath: 'accepted',
          }),
          measurements: expect.objectContaining({
            resolutionMs: expect.any(Number),
            candidateCount: 2,
          }),
        }),
        {
          metrics: [{ name: 'TrusteeVerificationResolutionMs', value: expect.any(Number) }],
          logger: context.logger,
        },
      );
    });

    test('emits TrusteeMatchVerificationResolved telemetry with wasPreselectedConfirmed=false when non-preselected trustee is approved', async () => {
      await useCase.approveVerification(context, 'verification-1', 'trustee-b');

      expect(mockCompleteTrace).toHaveBeenCalledWith(
        expect.anything(),
        'TrusteeMatchVerificationResolved',
        expect.objectContaining({
          properties: expect.objectContaining({
            wasPreselectedConfirmed: 'false',
            resolutionPath: 'manual-search',
          }),
        }),
        { metrics: expect.anything(), logger: context.logger },
      );
    });

    test('resolves wasPreselectedConfirmed against the top-ranked candidate, not discovery order', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        // Bob discovered first; Alice still ranks first, so approving her confirms the
        // preselection.
        findings: { ...sampleVerification.findings, candidates: [bob, alice] },
      });

      await useCase.approveVerification(context, 'verification-1', 'trustee-a');

      expect(mockCompleteTrace).toHaveBeenCalledWith(
        expect.anything(),
        'TrusteeMatchVerificationResolved',
        expect.objectContaining({
          properties: expect.objectContaining({ wasPreselectedConfirmed: 'true' }),
        }),
        { metrics: expect.anything(), logger: context.logger },
      );
    });

    test('treats no candidate as preselected when the findings have no candidates', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        findings: { ...sampleVerification.findings, candidates: [] },
      });

      await useCase.approveVerification(context, 'verification-1', 'trustee-new');

      expect(mockCompleteTrace).toHaveBeenCalledWith(
        expect.anything(),
        'TrusteeMatchVerificationResolved',
        expect.objectContaining({
          properties: expect.objectContaining({ wasPreselectedConfirmed: 'false' }),
          measurements: expect.objectContaining({ candidateCount: 0 }),
        }),
        { metrics: expect.anything(), logger: context.logger },
      );
    });

    test('reports resolutionMs as 0 when the verification has no createdOn', async () => {
      mockFindById.mockResolvedValue({ ...sampleVerification, createdOn: undefined });

      await useCase.approveVerification(context, 'verification-1', 'trustee-a');

      expect(mockCompleteTrace).toHaveBeenCalledWith(
        expect.anything(),
        'TrusteeMatchVerificationResolved',
        expect.objectContaining({
          measurements: expect.objectContaining({ resolutionMs: 0 }),
        }),
        { metrics: expect.anything(), logger: context.logger },
      );
    });

    test("includes the resolved trustee's 1-based rank as selectedCandidateRank", async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        findings: { ...sampleVerification.findings, candidates: [bob, alice] },
      });

      await useCase.approveVerification(context, 'verification-1', 'trustee-b');

      const [, , eventBody] = vi.mocked(context.observability.completeTrace).mock.calls[0];
      expect(eventBody.properties.selectedCandidateRank).toBe('2');
    });

    test('omits selectedCandidateRank from telemetry when the resolved trustee is not among the candidates', async () => {
      await useCase.approveVerification(context, 'verification-1', 'trustee-unknown');

      const [, , eventBody] = vi.mocked(context.observability.completeTrace).mock.calls[0];
      expect('selectedCandidateRank' in eventBody.properties).toBe(false);
    });

    test('omits caseId from telemetry for a caseless verification, without throwing', async () => {
      mockFindById.mockResolvedValue({ ...sampleVerification, caseId: undefined });

      await useCase.approveVerification(context, 'verification-1', 'trustee-a');

      const [, , eventBody] = vi.mocked(context.observability.completeTrace).mock.calls[0];
      expect('caseId' in eventBody.properties).toBe(false);
    });

    describe('when the verification lookup fails', () => {
      beforeEach(() => {
        mockFindById.mockRejectedValue(new NotFoundError('REPO', { message: 'Not found' }));
      });

      test('emits failed telemetry when approveVerification throws', async () => {
        await expect(
          useCase.approveVerification(context, 'missing-id', 'trustee-new'),
        ).rejects.toThrow();

        expect(mockCompleteTrace).toHaveBeenCalledWith(
          expect.anything(),
          'TrusteeMatchVerificationResolved',
          expect.objectContaining({ success: false, properties: { action: 'approve' } }),
          { logger: context.logger },
        );
      });

      test('throws NotFoundError when document does not exist', async () => {
        await expect(
          useCase.approveVerification(context, 'missing-id', 'trustee-new'),
        ).rejects.toThrow(NotFoundError);
      });

      test('does not enqueue a remap when the verification lookup fails', async () => {
        await expect(
          useCase.approveVerification(context, 'missing-id', 'trustee-new'),
        ).rejects.toThrow();

        expect(mockQueueTrusteeVerificationRemap).not.toHaveBeenCalled();
      });
    });

    test('throws NotFoundError when verification exists but is not pending', async () => {
      mockFindById.mockResolvedValue({ ...sampleVerification, status: 'approved' });

      await expect(
        useCase.approveVerification(context, 'verification-1', 'trustee-new'),
      ).rejects.toThrow(NotFoundError);
    });

    test('persists the approval and snapshot even when the remap enqueue fails afterward', async () => {
      mockQueueTrusteeVerificationRemap.mockRejectedValueOnce(new Error('queue unavailable'));

      await expect(
        useCase.approveVerification(context, 'verification-1', 'trustee-new'),
      ).rejects.toThrow();

      // The approval and its affectedCaseIds snapshot are the durable record we protect --
      // they're written before the enqueue, so a failed send doesn't lose them. The error
      // still propagates so a failure to notify the remap job is never silently swallowed.
      expect(mockUpdateIfPending).toHaveBeenCalledWith(
        'verification-1',
        expect.objectContaining({ status: 'approved' }),
      );
    });

    test('snapshots affectedCaseIds onto the same update call that sets status approved', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true, ...courtFields081 },
        { caseId: 'case-002', trusteeId: 'fp-abc123', isSurrogate: true, ...courtFields081 },
      ]);
      mockGetTrusteeAppointments.mockResolvedValue([
        { status: 'active', courtId: '081', chapter: '7', divisionCodes: ['081'] },
      ]);

      await useCase.approveVerification(context, 'verification-1', 'trustee-new');

      expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledWith(['fp-abc123']);
      expect(mockUpdateIfPending).toHaveBeenCalledWith(
        'verification-1',
        expect.objectContaining({
          status: 'approved',
          affectedCaseIds: ['case-001', 'case-002'],
        }),
      );
    });

    test('snapshots an empty affectedCaseIds array when no surrogates remain', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([]);

      await useCase.approveVerification(context, 'verification-1', 'trustee-new');

      expect(mockUpdateIfPending).toHaveBeenCalledWith(
        'verification-1',
        expect.objectContaining({ affectedCaseIds: [] }),
      );
    });

    // Ordering matters here, not just outcome: surrogates must be read while still live (before
    // the remap job can delete them) and the approval + snapshot must be durably persisted before
    // the remap is enqueued, so a failed enqueue never loses the record of what was approved or
    // what cases it affected. Proven above by outcome rather than instrumented call order:
    // 'snapshots affectedCaseIds onto the same update call that sets status approved' shows the
    // surrogate-derived values reach the persisted update, and 'persists the approval and
    // snapshot even when the remap enqueue fails afterward' shows the persist already completed
    // by the time a failing enqueue is reached.

    test('throws NotFoundError and does not enqueue the remap when a concurrent approval already won the pending transition', async () => {
      const repo = mockRepo({ findById: mockFindById });
      vi.spyOn(repo, 'updateIfPending').mockResolvedValue(false);
      vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(repo);

      const attempt = useCase.approveVerification(context, 'verification-1', 'trustee-new');

      await expect(attempt).rejects.toThrow(NotFoundError);
      await expect(attempt).rejects.toThrow('Pending verification verification-1 not found.');
      expect(mockQueueTrusteeVerificationRemap).not.toHaveBeenCalled();
    });

    describe('uncovered cases open appointment tasks instead of blocking approval (CAMS-956)', () => {
      // Realistic 3-segment case IDs. Coverage is decided from the court fields stored on each
      // placeholder row (epic decision 14), never from a DXTR case lookup.
      function placeholder(caseId: string, fields: Partial<SurrogateAppointment> = courtFields081) {
        return { caseId, trusteeId: 'fp-abc123', isSurrogate: true, ...fields };
      }

      let mockOpenOrJoin: Mock<TrusteeAppointmentVerificationRepository['openOrJoin']>;
      let approver: CamsUserReference;

      beforeEach(() => {
        mockOpenOrJoin = vi
          .fn<TrusteeAppointmentVerificationRepository['openOrJoin']>()
          .mockResolvedValue(undefined);
        vi.spyOn(factory, 'getTrusteeAppointmentVerificationRepository').mockReturnValue({
          openOrJoin: mockOpenOrJoin,
          search: vi.fn(),
          findById: vi.fn(),
          resolve: vi.fn(),
          release: vi.fn(),
        });
        approver = getCamsUserReference(context.session.user);
      });

      test('approves when the resolved trustee covers every affected case, opening no task', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          placeholder('081-24-00001'),
          placeholder('081-24-00002', { ...courtFields081, courtDivisionCode: '082' }),
        ]);
        mockGetTrusteeAppointments.mockResolvedValue([
          { status: 'active', courtId: '081', chapter: '7', divisionCodes: ['081', '082'] },
        ]);
        // A case not yet in CAMS has no DXTR case summary; coverage must come from the rows alone.
        vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockRejectedValue(
          new Error('case not found'),
        );

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockUpdateIfPending).toHaveBeenCalledWith(
          'verification-1',
          expect.objectContaining({ status: 'approved' }),
        );
        expect(mockOpenOrJoin).not.toHaveBeenCalled();
      });

      test('approves an uncovered case exactly as a covered one, then opens an appointment task for it as the approving user', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([placeholder('081-24-00001')]);
        mockGetTrusteeAppointments.mockResolvedValue([]);

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockCreateVariation).toHaveBeenCalled();
        expect(mockUpdateIfPending).toHaveBeenCalledWith(
          'verification-1',
          expect.objectContaining({ status: 'approved', affectedCaseIds: ['081-24-00001'] }),
        );
        expect(mockQueueTrusteeVerificationRemap).toHaveBeenCalled();
        expect(mockOpenOrJoin).toHaveBeenCalledTimes(1);
        expect(mockOpenOrJoin).toHaveBeenCalledWith(
          { trusteeId: 'trustee-new', courtId: '081', divisionCode: '081', chapter: '7' },
          '081-24-00001',
          'no-appointment',
          approver,
        );
      });

      test('opens a task only for the uncovered case of a multi-case verification', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          placeholder('081-24-00001'),
          placeholder('081-24-00002', { ...courtFields081, courtDivisionCode: '082' }),
        ]);
        // Covers 081-24-00001's division (081) but not 081-24-00002's (082).
        mockGetTrusteeAppointments.mockResolvedValue([
          { status: 'active', courtId: '081', chapter: '7', divisionCodes: ['081'] },
        ]);

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockOpenOrJoin).toHaveBeenCalledTimes(1);
        expect(mockOpenOrJoin).toHaveBeenCalledWith(
          { trusteeId: 'trustee-new', courtId: '081', divisionCode: '082', chapter: '7' },
          '081-24-00002',
          'no-appointment',
          approver,
        );
      });

      test("gives the appointment-inactive reason when the trustee's appointment for the case is not active", async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([placeholder('081-24-00001')]);
        mockGetTrusteeAppointments.mockResolvedValue([
          { status: 'inactive', courtId: '081', chapter: '7', divisionCodes: ['081'] },
        ]);

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockOpenOrJoin).toHaveBeenCalledWith(
          expect.anything(),
          '081-24-00001',
          'appointment-inactive',
          approver,
        );
      });

      test('a closed placeholder (unassignedOn set) opens no task; approval succeeds', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          placeholder('081-24-00001', { ...courtFields081, unassignedOn: '2024-06-30' }),
        ]);
        mockGetTrusteeAppointments.mockResolvedValue([]);

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockUpdateIfPending).toHaveBeenCalledWith(
          'verification-1',
          expect.objectContaining({ status: 'approved' }),
        );
        expect(mockOpenOrJoin).not.toHaveBeenCalled();
      });

      test('a parked placeholder (case not yet in CAMS) opens no task; approval succeeds', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          placeholder('081-24-00001', {
            ...courtFields081,
            documentType: 'CASE_APPOINTMENT_UNATTACHED',
          }),
        ]);
        mockGetTrusteeAppointments.mockResolvedValue([]);

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockUpdateIfPending).toHaveBeenCalled();
        expect(mockOpenOrJoin).not.toHaveBeenCalled();
      });

      test.each([['courtId'], ['courtDivisionCode'], ['chapter']])(
        'a placeholder row with no %s opens no task; approval succeeds',
        async (missingField) => {
          const incomplete = { ...courtFields081 };
          delete incomplete[missingField as keyof typeof incomplete];
          mockGetSurrogatesByFingerprints.mockResolvedValue([
            placeholder('081-24-00001', incomplete),
          ]);
          mockGetTrusteeAppointments.mockResolvedValue([]);

          await useCase.approveVerification(context, 'verification-1', 'trustee-new');

          expect(mockUpdateIfPending).toHaveBeenCalled();
          expect(mockOpenOrJoin).not.toHaveBeenCalled();
        },
      );

      test('a failed task write after the approval is logged, and the approval still succeeds', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([placeholder('081-24-00001')]);
        mockGetTrusteeAppointments.mockResolvedValue([]);
        mockOpenOrJoin.mockRejectedValue(new Error('write failed'));
        const errorSpy = vi.spyOn(context.logger, 'error');

        await expect(
          useCase.approveVerification(context, 'verification-1', 'trustee-new'),
        ).resolves.toBeUndefined();

        expect(mockQueueTrusteeVerificationRemap).toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(
          'TRUSTEE-MATCH-VERIFICATION-USE-CASE',
          expect.stringMatching(/081-24-00001.*trustee-new/),
          expect.anything(),
        );
      });

      test('one failed task write does not stop the remaining cases from opening theirs', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          placeholder('081-24-00001'),
          placeholder('081-24-00002'),
        ]);
        mockGetTrusteeAppointments.mockResolvedValue([]);
        mockOpenOrJoin
          .mockRejectedValueOnce(new Error('write failed'))
          .mockResolvedValueOnce(undefined);
        const errorSpy = vi.spyOn(context.logger, 'error');

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockOpenOrJoin).toHaveBeenCalledTimes(2);
        expect(mockOpenOrJoin).toHaveBeenLastCalledWith(
          expect.anything(),
          '081-24-00002',
          'no-appointment',
          approver,
        );
        expect(errorSpy).toHaveBeenCalledTimes(1);
      });

      test('an approval whose status write fails opens no task', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([placeholder('081-24-00001')]);
        mockGetTrusteeAppointments.mockResolvedValue([]);
        mockUpdateIfPending.mockRejectedValue(new Error('db'));

        await expect(
          useCase.approveVerification(context, 'verification-1', 'trustee-new'),
        ).rejects.toThrow();

        expect(mockOpenOrJoin).not.toHaveBeenCalled();
      });

      test('an approval that loses the race to a concurrent approval opens no task', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([placeholder('081-24-00001')]);
        mockGetTrusteeAppointments.mockResolvedValue([]);
        mockUpdateIfPending.mockResolvedValue(false);

        await expect(
          useCase.approveVerification(context, 'verification-1', 'trustee-new'),
        ).rejects.toThrow();

        expect(mockOpenOrJoin).not.toHaveBeenCalled();
      });

      test('never fetches trustee appointments when there are no affected cases', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([]);

        await useCase.approveVerification(context, 'verification-1', 'trustee-new');

        expect(mockGetTrusteeAppointments).not.toHaveBeenCalled();
        expect(mockUpdateIfPending).toHaveBeenCalledWith(
          'verification-1',
          expect.objectContaining({ status: 'approved' }),
        );
      });
    });

    describe('ACMS professional id linking', () => {
      const acmsProfessionalId = 'NY-00063';
      const systemUser = { id: 'SYSTEM', name: 'SYSTEM' };
      let professionalIdsRepo: MockMongoRepository;

      function seedProfessionalId(
        camsTrusteeId: string,
        disposition: 'linked' | 'no-match' | 'ambiguous' | 'skipped',
        options: { acmsId?: string; variant?: string } = {},
      ) {
        return professionalIdsRepo.upsertProfessionalId(
          {
            documentType: 'TRUSTEE_PROFESSIONAL_ID',
            camsTrusteeId,
            acmsProfessionalId: options.acmsId ?? acmsProfessionalId,
            disposition,
            nameMatchCount: 0,
            evidence: { ...MockData.getTrusteeMatchFindings(), variant: options.variant },
          },
          systemUser,
        );
      }

      // An unresolved record of another ACMS id whose source record has the same contact data,
      // so it shares this task's fingerprint and variant.
      function seedSharedFingerprintRecord(
        acmsId: string,
        disposition: 'no-match' | 'ambiguous' | 'skipped' = 'no-match',
        variant: string = sampleVerification.variant,
      ) {
        return seedProfessionalId(sampleVerification.fingerprint, disposition, { acmsId, variant });
      }

      beforeEach(() => {
        professionalIdsRepo = new MockMongoRepository();
        vi.spyOn(factory, 'getTrusteeProfessionalIdsRepository').mockReturnValue(
          professionalIdsRepo,
        );
        mockFindById.mockResolvedValue({ ...sampleVerification, acmsProfessionalId });
      });

      test('links the ACMS professional id to the approved trustee with the reviewed findings as evidence', async () => {
        const upsertSpy = vi.spyOn(professionalIdsRepo, 'upsertProfessionalId');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        expect(upsertSpy).toHaveBeenCalledWith(
          {
            documentType: 'TRUSTEE_PROFESSIONAL_ID',
            camsTrusteeId: 'trustee-b',
            acmsProfessionalId,
            disposition: 'linked',
            linkMethod: 'manual',
            nameMatchCount: 2,
            evidence: {
              ...sampleVerification.findings,
              match: { trusteeId: 'trustee-b', score: {}, resolvedBy: 'manualApproval' },
              variant: sampleVerification.variant,
            },
          },
          expect.objectContaining({ id: expect.any(String) }),
        );
        const links = await professionalIdsRepo.findByAcmsProfessionalId(acmsProfessionalId);
        expect(links.map((link) => link.camsTrusteeId)).toEqual(['trustee-b']);
      });

      test("removes this ACMS id's fingerprint-keyed unresolved record", async () => {
        await seedProfessionalId(sampleVerification.fingerprint, 'linked');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        const remaining = await professionalIdsRepo.findByCamsTrusteeId(
          sampleVerification.fingerprint,
        );
        expect(remaining).toEqual([]);
      });

      test.each(['no-match', 'ambiguous'] as const)(
        'links another ACMS id that shares the fingerprint and variant (%s) to the approved trustee as manual',
        async (disposition) => {
          await seedProfessionalId(sampleVerification.fingerprint, 'no-match');
          await seedSharedFingerprintRecord('UT-05321', disposition);
          const upsertSpy = vi.spyOn(professionalIdsRepo, 'upsertProfessionalId');

          await useCase.approveVerification(context, 'verification-1', 'trustee-b');

          expect(upsertSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              camsTrusteeId: 'trustee-b',
              acmsProfessionalId: 'UT-05321',
              disposition: 'linked',
              linkMethod: 'manual',
              evidence: expect.objectContaining({
                match: { trusteeId: 'trustee-b', score: {}, resolvedBy: 'manualApproval' },
                variant: sampleVerification.variant,
              }),
            }),
            expect.objectContaining({ id: expect.any(String) }),
          );
          const links = await professionalIdsRepo.findByAcmsProfessionalId('UT-05321');
          expect(links.map((link) => link.camsTrusteeId)).toEqual(['trustee-b']);
          expect(
            await professionalIdsRepo.findUnresolvedByFingerprint(sampleVerification.fingerprint),
          ).toEqual([]);
        },
      );

      test('links several other ACMS ids that share the fingerprint', async () => {
        await seedProfessionalId(sampleVerification.fingerprint, 'no-match');
        await seedSharedFingerprintRecord('UT-05321');
        await seedSharedFingerprintRecord('CA-00012', 'ambiguous');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        const linked = await professionalIdsRepo.findByCamsTrusteeId('trustee-b');
        expect(linked.map((link) => link.acmsProfessionalId).sort()).toEqual([
          'CA-00012',
          'NY-00063',
          'UT-05321',
        ]);
      });

      test('leaves an unresolved record whose stored variant differs from the approved variant', async () => {
        await seedSharedFingerprintRecord('UT-05321', 'no-match', 'a different variant');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        expect(await professionalIdsRepo.findByAcmsProfessionalId('UT-05321')).toEqual([]);
        const unresolved = await professionalIdsRepo.findUnresolvedByFingerprint(
          sampleVerification.fingerprint,
        );
        expect(unresolved.map((record) => record.acmsProfessionalId)).toEqual(['UT-05321']);
      });

      test('does not move a link another ACMS id already has on a different trustee', async () => {
        await seedSharedFingerprintRecord('UT-05321');
        await seedProfessionalId('trustee-old', 'linked', { acmsId: 'UT-05321' });

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        const links = await professionalIdsRepo.findByAcmsProfessionalId('UT-05321');
        expect(links.map((link) => link.camsTrusteeId)).toEqual(['trustee-old']);
      });

      test('ignores a record keyed by the fingerprint that is neither no-match nor ambiguous', async () => {
        await seedSharedFingerprintRecord('UT-05321', 'skipped');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        expect(await professionalIdsRepo.findByAcmsProfessionalId('UT-05321')).toEqual([]);
      });

      test('fails the approval, leaving it pending, when linking another ACMS id throws', async () => {
        await seedSharedFingerprintRecord('UT-05321');
        vi.spyOn(professionalIdsRepo, 'upsertProfessionalId')
          .mockResolvedValueOnce({} as never)
          .mockRejectedValueOnce(new CamsError('TEST', { message: 'sibling write failed' }));

        await expect(
          useCase.approveVerification(context, 'verification-1', 'trustee-b'),
        ).rejects.toThrow('sibling write failed');

        expect(mockUpdateIfPending).not.toHaveBeenCalled();
      });

      test('moves an existing link on a different trustee to the approved trustee', async () => {
        await seedProfessionalId('trustee-old', 'linked');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        const links = await professionalIdsRepo.findByAcmsProfessionalId(acmsProfessionalId);
        expect(links.map((link) => link.camsTrusteeId)).toEqual(['trustee-b']);
      });

      test('keeps an existing link that is already on the approved trustee', async () => {
        await seedProfessionalId('trustee-b', 'linked');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        const links = await professionalIdsRepo.findByAcmsProfessionalId(acmsProfessionalId);
        expect(links).toEqual([
          expect.objectContaining({ camsTrusteeId: 'trustee-b', createdBy: systemUser }),
        ]);
      });

      test.each([
        { method: 'findByAcmsProfessionalId' as const },
        { method: 'deleteLink' as const },
      ])(
        'fails the approval without writing the new link when $method throws',
        async ({ method }) => {
          await seedProfessionalId('trustee-old', 'linked');
          vi.spyOn(professionalIdsRepo, method).mockRejectedValue(
            new CamsError('TEST', { message: 'write failed' }),
          );
          const upsertSpy = vi.spyOn(professionalIdsRepo, 'upsertProfessionalId');

          await expect(
            useCase.approveVerification(context, 'verification-1', 'trustee-b'),
          ).rejects.toThrow('write failed');

          expect(upsertSpy).not.toHaveBeenCalled();
          const links = await professionalIdsRepo.findByCamsTrusteeId('trustee-old');
          expect(links).toHaveLength(1);
          expect(mockUpdateIfPending).not.toHaveBeenCalled();
        },
      );

      test('fails the approval and keeps the fingerprint-keyed records when writing the new link throws', async () => {
        vi.spyOn(professionalIdsRepo, 'upsertProfessionalId').mockRejectedValue(
          new CamsError('TEST', { message: 'write failed' }),
        );
        const deleteLinkSpy = vi.spyOn(professionalIdsRepo, 'deleteLink');

        await expect(
          useCase.approveVerification(context, 'verification-1', 'trustee-b'),
        ).rejects.toThrow('write failed');

        expect(deleteLinkSpy).not.toHaveBeenCalledWith(
          sampleVerification.fingerprint,
          acmsProfessionalId,
        );
        expect(mockUpdateIfPending).not.toHaveBeenCalled();
      });

      test('still approves and logs when the fingerprint-keyed cleanup throws', async () => {
        vi.spyOn(professionalIdsRepo, 'deleteLink').mockRejectedValue(new Error('delete failed'));
        const loggerWarnSpy = vi.spyOn(context.logger, 'warn');

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        expect(loggerWarnSpy).toHaveBeenCalledWith(
          expect.any(String),
          expect.stringContaining(sampleVerification.fingerprint),
          expect.any(Error),
        );
        expect(mockUpdateIfPending).toHaveBeenCalled();
        expect(mockQueueTrusteeVerificationRemap).toHaveBeenCalled();
        const links = await professionalIdsRepo.findByAcmsProfessionalId(acmsProfessionalId);
        expect(links.map((link) => link.camsTrusteeId)).toEqual(['trustee-b']);
      });

      test('makes no professional-id calls when the verification has no ACMS professional id', async () => {
        mockFindById.mockResolvedValue(sampleVerification);
        const spies = [
          vi.spyOn(professionalIdsRepo, 'findByAcmsProfessionalId'),
          vi.spyOn(professionalIdsRepo, 'findUnresolvedByFingerprint'),
          vi.spyOn(professionalIdsRepo, 'deleteLink'),
          vi.spyOn(professionalIdsRepo, 'upsertProfessionalId'),
        ];

        await useCase.approveVerification(context, 'verification-1', 'trustee-b');

        spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
        expect(mockUpdateIfPending).toHaveBeenCalled();
      });
    });
  });

  describe('getEnrichedVerification', () => {
    let mockTrusteeRead: ReturnType<typeof vi.fn>;

    const makeTrustee = (trusteeId: string) => ({
      trusteeId,
      name: `Trustee ${trusteeId}`,
      public: {
        address: { address1: '123 Main St' },
        phone: { number: '555-1234' },
        email: 'trustee@example.com',
      },
    });

    beforeEach(() => {
      mockTrusteeRead = vi
        .fn()
        .mockImplementation((trusteeId: string) => Promise.resolve(makeTrustee(trusteeId)));

      vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
        mockRepo({ read: mockTrusteeRead }),
      );
    });

    test('returns the stored findings unchanged, without reading any trustee', async () => {
      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.findings).toEqual(sampleVerification.findings);
      expect(mockTrusteeRead).not.toHaveBeenCalled();
    });

    test('backfills resolvedTrusteeName when an approved task has none', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        status: 'approved',
        resolvedTrusteeId: 'trustee-z',
        resolvedTrusteeName: undefined,
      });
      mockTrusteeRead.mockImplementation((trusteeId: string) => {
        if (trusteeId === 'trustee-z') return Promise.resolve(makeTrustee('trustee-z'));
        return Promise.resolve(makeTrustee(trusteeId));
      });

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.resolvedTrusteeName).toBe('Trustee trustee-z');
    });

    test('leaves resolvedTrusteeName undefined when the backfill lookup fails', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        status: 'approved',
        resolvedTrusteeId: 'trustee-z',
        resolvedTrusteeName: undefined,
      });
      mockTrusteeRead.mockImplementation((trusteeId: string) => {
        if (trusteeId === 'trustee-z') return Promise.reject(new Error('not found'));
        return Promise.resolve(makeTrustee(trusteeId));
      });

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.resolvedTrusteeName).toBeUndefined();
    });

    test('does not attempt to backfill resolvedTrusteeName when already present', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        status: 'approved',
        resolvedTrusteeId: 'trustee-a',
        resolvedTrusteeName: 'Already Resolved',
      });

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.resolvedTrusteeName).toBe('Already Resolved');
    });

    test('includes affectedCaseIds from surrogate rows sharing the fingerprint', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true },
        { caseId: 'case-002', trusteeId: 'fp-abc123', isSurrogate: true },
      ]);

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledWith(['fp-abc123']);
      expect(result.affectedCaseIds).toEqual(['case-001', 'case-002']);
    });

    test('returns an empty affectedCaseIds when no surrogate cases remain (resolution already in progress or complete)', async () => {
      mockGetSurrogatesByFingerprints.mockResolvedValue([]);

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.affectedCaseIds).toEqual([]);
    });

    test('reads affectedCaseIds from the persisted snapshot for an approved verification, without querying surrogates', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        status: 'approved',
        resolvedTrusteeId: 'trustee-a',
        affectedCaseIds: ['case-001', 'case-002'],
      });

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.affectedCaseIds).toEqual(['case-001', 'case-002']);
      expect(mockGetSurrogatesByFingerprints).not.toHaveBeenCalled();
    });

    test('falls back to an empty affectedCaseIds for an approved verification with no persisted snapshot', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        status: 'approved',
        resolvedTrusteeId: 'trustee-a',
        affectedCaseIds: undefined,
      });

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.affectedCaseIds).toEqual([]);
    });

    test('derives affectedCaseIds live for a rejected verification rather than reading a snapshot', async () => {
      mockFindById.mockResolvedValue({
        ...sampleVerification,
        status: 'rejected',
        affectedCaseIds: undefined,
      });
      mockGetSurrogatesByFingerprints.mockResolvedValue([
        { caseId: 'case-001', trusteeId: 'fp-abc123', isSurrogate: true },
      ]);

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledWith(['fp-abc123']);
      expect(result.affectedCaseIds).toEqual(['case-001']);
    });

    test('logs a warning when affected case count exceeds the sanity cap', async () => {
      const manyCases = Array.from({ length: 51 }, (_, i) => ({
        caseId: `case-${i}`,
        trusteeId: 'fp-abc123',
        isSurrogate: true,
      }));
      mockGetSurrogatesByFingerprints.mockResolvedValue(manyCases);
      const warnSpy = vi.spyOn(context.logger, 'warn');

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.affectedCaseIds).toHaveLength(51);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('fp-abc123'),
      );
    });

    test('does not log a warning when affected case count is exactly at the sanity cap', async () => {
      const exactlyCapCases = Array.from({ length: 50 }, (_, i) => ({
        caseId: `case-${i}`,
        trusteeId: 'fp-abc123',
        isSurrogate: true,
      }));
      mockGetSurrogatesByFingerprints.mockResolvedValue(exactlyCapCases);
      const warnSpy = vi.spyOn(context.logger, 'warn');

      const result = await useCase.getEnrichedVerification(context, 'verification-1');

      expect(result.affectedCaseIds).toHaveLength(50);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    test('rethrows via getCamsError when findById fails', async () => {
      mockFindById.mockRejectedValue(new Error('db unavailable'));

      await expect(
        useCase.getEnrichedVerification(context, 'verification-1'),
      ).rejects.toMatchObject({
        isCamsError: true,
        module: 'TRUSTEE-MATCH-VERIFICATION-USE-CASE',
        originalError: expect.stringContaining('db unavailable'),
      });
    });

    describe('appointmentTaskPreview', () => {
      const surrogate = (
        caseId: string,
        overrides: Partial<{ courtId: string; courtDivisionCode: string; chapter: string }> = {},
      ) => ({
        caseId,
        trusteeId: 'fp-abc123',
        isSurrogate: true,
        courtId: '081',
        courtDivisionCode: '081',
        chapter: '7',
        ...overrides,
      });

      beforeEach(() => {
        vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([
          {
            courtId: '081',
            courtName: 'Eastern District of Missouri',
            courtDivisionCode: '081',
            courtDivisionName: 'St. Louis',
          },
        ] as Awaited<ReturnType<CourtsUseCase['getCourts']>>);
      });

      test('is omitted when no trusteeId is given', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([surrogate('case-001')]);

        const result = await useCase.getEnrichedVerification(context, 'verification-1');

        expect(result).not.toHaveProperty('appointmentTaskPreview');
        expect(mockGetTrusteeAppointments).not.toHaveBeenCalled();
      });

      test('names one group for a single uncovered case', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([surrogate('case-001')]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(mockGetTrusteeAppointments).toHaveBeenCalledWith('trustee-a');
        expect(result.appointmentTaskPreview).toEqual([
          {
            courtId: '081',
            courtDivisionCode: '081',
            courtName: 'Eastern District of Missouri',
            courtDivisionName: 'St. Louis',
            chapter: '7',
            caseCount: 1,
          },
        ]);
      });

      test('counts cases that share a court, division and chapter in one group', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          surrogate('case-001'),
          surrogate('case-002'),
        ]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(result.appointmentTaskPreview).toHaveLength(1);
        expect(result.appointmentTaskPreview![0].caseCount).toBe(2);
      });

      test('counts a case with two placeholder rows for the same tuple once', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          surrogate('case-001'),
          surrogate('case-001'),
        ]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(result.appointmentTaskPreview![0].caseCount).toBe(1);
      });

      test('splits cases in different chapters into separate groups', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          surrogate('case-001', { chapter: '7' }),
          surrogate('case-002', { chapter: '13' }),
        ]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(result.appointmentTaskPreview?.map((g) => g.chapter).sort()).toEqual(['13', '7']);
      });

      test.each(['courtId', 'courtDivisionCode', 'chapter'] as const)(
        'excludes a surrogate that is missing %s',
        async (field) => {
          mockGetSurrogatesByFingerprints.mockResolvedValue([
            surrogate('case-001', { [field]: undefined }),
          ]);

          const result = await useCase.getEnrichedVerification(
            context,
            'verification-1',
            'trustee-a',
          );

          expect(result.appointmentTaskPreview).toEqual([]);
        },
      );

      test('leaves out parked and closed rows, which approval does not open a task for', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([
          surrogate('case-open'),
          { ...surrogate('case-parked'), documentType: 'CASE_APPOINTMENT_UNATTACHED' },
          { ...surrogate('case-closed'), unassignedOn: '2024-01-01T00:00:00.000Z' },
        ]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(result.appointmentTaskPreview).toHaveLength(1);
        expect(result.appointmentTaskPreview![0].caseCount).toBe(1);
      });

      test('returns an empty array when the trustee already covers every case', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([surrogate('case-001')]);
        mockGetTrusteeAppointments.mockResolvedValue([
          {
            status: 'active',
            courtId: '081',
            divisionCode: '081',
            chapter: '7',
            appointmentType: 'panel',
          },
        ]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(result.appointmentTaskPreview).toEqual([]);
      });

      test('leaves court names out when the court cannot be resolved', async () => {
        vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue([]);
        mockGetSurrogatesByFingerprints.mockResolvedValue([surrogate('case-001')]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(result.appointmentTaskPreview![0]).not.toHaveProperty('courtName');
        expect(result.appointmentTaskPreview![0]).not.toHaveProperty('courtDivisionName');
      });

      test('fetches the surrogates once for both affectedCaseIds and the preview', async () => {
        mockGetSurrogatesByFingerprints.mockResolvedValue([surrogate('case-001')]);

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(mockGetSurrogatesByFingerprints).toHaveBeenCalledTimes(1);
        expect(result.affectedCaseIds).toEqual(['case-001']);
      });

      test('is omitted for an approved verification', async () => {
        mockFindById.mockResolvedValue({
          ...sampleVerification,
          status: 'approved',
          affectedCaseIds: ['case-001'],
        });

        const result = await useCase.getEnrichedVerification(
          context,
          'verification-1',
          'trustee-a',
        );

        expect(result).not.toHaveProperty('appointmentTaskPreview');
        expect(mockGetTrusteeAppointments).not.toHaveBeenCalled();
      });
    });
  });

  describe('scoreManualCandidate', () => {
    let mockTrusteeRead: ReturnType<typeof vi.fn>;

    // Real pipeline-generated findings (see trustee-match-findings.scenarios.ts): an exact name
    // match whose contact fields all differ, so sourceNormalized.firstName/lastName are
    // populated the way a real stored task's are - scoring directly against the test's own
    // hand-built {} sourceNormalized would make every scorer return a tautological "nothing to
    // compare" result.
    // Built fresh in beforeEach, not once at describe-scope: scoreManualCandidate's own test
    // below asserts this object is never mutated, and a shared instance would let an earlier
    // test's mutation (if the implementation regressed) go unnoticed by that test's own
    // before/after snapshot while still failing when run in isolation.
    let verificationWithRealSource: TrusteeMatchVerification;

    const makeManualTrustee = (trusteeId: string, overrides: Partial<Trustee['public']> = {}) =>
      MockData.getTrustee({
        trusteeId,
        firstName: 'Rowan',
        lastName: 'Relocated',
        name: 'Rowan Relocated',
        public: {
          address: {
            address1: '1 Any St',
            city: 'Phoenix',
            state: 'AZ',
            zipCode: '85004',
            countryCode: 'US',
          },
          phones: [{ number: '602-555-0155', type: 'office' }],
          email: 'rowan@relocated.example.com',
          ...overrides,
        },
      });

    beforeEach(() => {
      const scenarioFindings = MockData.getTrusteeMatchScenarioFindings('oneCandidateExactName');
      verificationWithRealSource = {
        ...sampleVerification,
        findings: { ...scenarioFindings, candidates: [alice, bob] },
      };
      mockFindById.mockResolvedValue(verificationWithRealSource);
      mockTrusteeRead = vi
        .fn()
        .mockImplementation((trusteeId: string) => Promise.resolve(makeManualTrustee(trusteeId)));
      vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
        mockRepo({ read: mockTrusteeRead }),
      );
    });

    test('reads the picked trustee and scores it against the stored source with the real scorer, finding every field matches', async () => {
      const result = await useCase.scoreManualCandidate(
        context,
        'verification-1',
        'trustee-manual',
      );

      expect(mockTrusteeRead).toHaveBeenCalledWith('trustee-manual');
      const manual = result.findings.candidates.find(
        (c) => c.camsRaw.trusteeId === 'trustee-manual',
      );
      expect(manual!.origin).toBe('manual-search');
      expect(manual!.scores.doesNameMatch).toEqual({ pass: true, quality: 'exact' });
      expect(manual!.scores.doesStateMatch).toEqual({ pass: true });
      expect(manual!.scores.doesEmailMatch).toEqual({ pass: true });
    });

    test('scores a genuine mismatch as a fail, not just "defined"', async () => {
      mockTrusteeRead.mockResolvedValue(
        makeManualTrustee('trustee-manual', {
          phones: [{ number: '000-000-0000', type: 'office' }],
        }),
      );

      const result = await useCase.scoreManualCandidate(
        context,
        'verification-1',
        'trustee-manual',
      );

      const manual = result.findings.candidates.find(
        (c) => c.camsRaw.trusteeId === 'trustee-manual',
      );
      expect(manual!.scores.doesPhoneMatch).toEqual(expect.objectContaining({ pass: false }));
    });

    test('never persists the manual pick - only a preview for the confirm screen', async () => {
      await useCase.scoreManualCandidate(context, 'verification-1', 'trustee-manual');

      expect(mockUpdateIfPending).not.toHaveBeenCalled();
    });

    test('does not mutate the stored sourceNormalized object while scoring', async () => {
      const storedSourceNormalized = verificationWithRealSource.findings.sourceNormalized;
      const before = structuredClone(storedSourceNormalized);

      await useCase.scoreManualCandidate(context, 'verification-1', 'trustee-manual');

      expect(storedSourceNormalized).toEqual(before);
    });

    test('keeps the two existing (ranked) candidates alongside the newly-scored manual one, in the returned preview only', async () => {
      const result = await useCase.scoreManualCandidate(
        context,
        'verification-1',
        'trustee-manual',
      );

      expect(result.findings.candidates).toHaveLength(3);
      expect(result.findings.candidates.map((c) => c.camsRaw.trusteeId)).toEqual(
        expect.arrayContaining(['trustee-a', 'trustee-b', 'trustee-manual']),
      );
    });

    test('replaces an existing candidate with the same trusteeId rather than duplicating it, in the returned preview', async () => {
      const result = await useCase.scoreManualCandidate(context, 'verification-1', 'trustee-a');

      const trusteeAEntries = result.findings.candidates.filter(
        (c) => c.camsRaw.trusteeId === 'trustee-a',
      );
      expect(trusteeAEntries).toHaveLength(1);
      expect(trusteeAEntries[0].origin).toBe('manual-search');
    });

    test('reads the picked trustee without waiting for the verification read to resolve first', async () => {
      let resolveFindById!: (value: TrusteeMatchVerification) => void;
      mockFindById.mockReturnValue(
        new Promise((resolve) => {
          resolveFindById = resolve;
        }),
      );

      const attempt = useCase.scoreManualCandidate(context, 'verification-1', 'trustee-manual');

      // Lets any synchronously-queued microtasks (the two reads firing side by side under
      // Promise.all) settle before asserting, without resolving findById's own promise yet.
      await Promise.resolve();

      expect(mockTrusteeRead).toHaveBeenCalledWith('trustee-manual');

      resolveFindById(verificationWithRealSource);
      await attempt;
    });

    test('throws when the verification is not pending', async () => {
      mockFindById.mockResolvedValue({ ...verificationWithRealSource, status: 'approved' });

      const attempt = useCase.scoreManualCandidate(context, 'verification-1', 'trustee-manual');

      await expect(attempt).rejects.toThrow(NotFoundError);
      await expect(attempt).rejects.toThrow('Pending verification verification-1 not found.');
    });

    test('rethrows via getCamsError when the picked trustee cannot be read', async () => {
      mockTrusteeRead.mockRejectedValue(new Error('trustee not found'));

      await expect(
        useCase.scoreManualCandidate(context, 'verification-1', 'trustee-missing'),
      ).rejects.toMatchObject({
        isCamsError: true,
        module: 'TRUSTEE-MATCH-VERIFICATION-USE-CASE',
        originalError: expect.stringContaining('trustee not found'),
      });
    });
  });
});
