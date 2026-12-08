import { vi, describe, test, expect, beforeEach } from 'vitest';
import { TrusteeMatchVerificationController } from './trustee-match-verification.controller';
import { TrusteeMatchVerificationUseCase } from '../../use-cases/trustee-match-verification/trustee-match-verification.use-case';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { ApplicationContext } from '../../adapters/types/basic';
import { TrusteeMatchVerification } from '@common/cams/trustee-match-verification';
import factory from '../../factory';
import { getCamsError } from '../../common-errors/error-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { CamsRole } from '@common/cams/roles';
import { CourtsUseCase } from '../../use-cases/courts/courts';
import MockData from '@common/cams/test-utilities/mock-data';

describe('TrusteeMatchVerificationController', () => {
  let context: ApplicationContext;

  const sampleOrder: TrusteeMatchVerification = {
    id: 'case-001:john doe',
    documentType: 'TRUSTEE_MATCH_VERIFICATION',
    taskType: 'trustee-match',
    caseId: 'case-001',
    courtId: '081',
    status: 'pending',
    mismatchReason: 'ambiguous',
    sourceTrustee: { fullName: 'John Doe' },
    source: 'DXTR',
    findings: MockData.getTrusteeMatchFindings({
      candidates: [
        MockData.getTrusteeMatchCandidate({ trusteeId: 'trustee-001', name: 'John Doe' }),
      ],
    }),
    updatedOn: '2026-01-15T10:00:00.000Z',
    updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
    createdOn: '2026-01-15T10:00:00.000Z',
    createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
    taskDate: '2026-01-15T10:00:00.000Z',
    fingerprint: 'fp-abc123',
    variant: '{"firstName":"john","lastName":"doe"}',
  };

  const mockTrustee = {
    public: {
      address: {
        address1: '123 Main St',
        city: 'New York',
        state: 'NY',
        zipCode: '10001',
        countryCode: 'US',
      },
      phone: { number: '(212) 555-0100' },
      email: 'john.doe@example.com',
    },
  };

  const mockAppointments = [
    {
      id: 'appt-001',
      trusteeId: 'trustee-001',
      chapter: '7',
      appointmentType: 'panel',
      courtId: '081',
      courtName: 'Test Court',
      courtDivisionName: 'Division A',
      appointedDate: '2020-01-01',
      status: 'active',
      effectiveDate: '2020-01-01',
    },
  ];

  function mockVerificationRepo(orders: TrusteeMatchVerification[]) {
    vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        search: vi.fn().mockResolvedValue(orders),
      }),
    );
  }

  const mockCourts = [
    {
      courtId: '081',
      courtName: 'Test Court',
      courtDivisionCode: '081',
      courtDivisionName: 'Division A',
      officeName: '',
      officeCode: '',
      groupDesignator: '',
      regionId: '',
      regionName: '',
    },
  ];

  function mockEnrichmentRepos() {
    vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        read: vi.fn().mockResolvedValue(mockTrustee),
      }),
    );
    vi.spyOn(factory, 'getTrusteeAppointmentsRepository').mockReturnValue(
      Object.assign(new MockMongoRepository(), {
        getTrusteeAppointments: vi.fn().mockResolvedValue(mockAppointments),
      }),
    );
    vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    context.featureFlags['trustee-verification-enabled'] = true;
    context.request.method = 'GET';
    context.session.user.roles = [CamsRole.DataVerifier];
  });

  test('should return 404 when trustee-verification-enabled flag is off', async () => {
    context.featureFlags['trustee-verification-enabled'] = false;

    const controller = new TrusteeMatchVerificationController();
    const response = await controller.handleRequest(context);

    expect(response.statusCode).toBe(404);
  });

  test.each([
    ['GET list', {}],
    ['GET by ID', { id: 'case-001:john doe' }],
  ])(
    'should reject %s when user does not have DataVerifier role',
    async (_label, params: Record<string, string>) => {
      context.session.user.roles = [CamsRole.TrialAttorney];
      context.request.params = params;
      const repoSpy = vi.spyOn(factory, 'getTrusteeMatchVerificationRepository');

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Unauthorized');
      expect(repoSpy).not.toHaveBeenCalled();
    },
  );

  describe('GET list', () => {
    test('should return verification list items with their source', async () => {
      const { findings: _findings, ...searchResult } = sampleOrder;
      mockVerificationRepo([searchResult as TrusteeMatchVerification]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(response.body.data).toHaveLength(1);
      const item = response.body.data[0];
      expect(item.id).toBe(sampleOrder.id);
      expect(item.source).toBe('DXTR');
      expect(item).not.toHaveProperty('findings');
    });

    test('should return empty array when repository returns no documents', async () => {
      mockVerificationRepo([]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(response.statusCode).toBe(200);
      expect(response.body.data).toEqual([]);
    });

    test('should throw a CamsError when the repository throws', async () => {
      const error = new Error('Database failure');
      vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          search: vi.fn().mockRejectedValue(error),
        }),
      );

      const controller = new TrusteeMatchVerificationController();
      const expectedError = getCamsError(error, 'TRUSTEE-MATCH-VERIFICATION-CONTROLLER');

      await expect(controller.handleRequest(context)).rejects.toThrow(expectedError.message);
    });

    test('should map the ?status= query param through to the repository search', async () => {
      context.request.query = { status: 'approved,rejected' };
      const search = vi.fn().mockResolvedValue([]);
      vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), { search }),
      );
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      await controller.handleRequest(context);

      expect(search).toHaveBeenCalledWith({ status: ['approved'] });
    });

    test('should return an empty array without querying the repository when the status filter contains only unsupported statuses', async () => {
      context.request.query = { status: 'rejected' };
      const search = vi.fn().mockResolvedValue([sampleOrder]);
      vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), { search }),
      );

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(search).not.toHaveBeenCalled();
      expect(response.body.data).toEqual([]);
    });
  });

  describe('GET by ID', () => {
    test('should return a single verification with its stored findings', async () => {
      context.request.params = { id: 'case-001:john doe' };
      vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          findById: vi.fn().mockResolvedValue(sampleOrder),
        }),
      );
      mockEnrichmentRepos();

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      const data = response.body.data as TrusteeMatchVerification;
      expect(data.id).toBe('case-001:john doe');
      expect(data.findings).toEqual(sampleOrder.findings);
    });

    test('should pass the trusteeId query parameter through to the use case', async () => {
      context.request.params = { id: 'verification-1' };
      context.request.query = { trusteeId: 'trustee-a' };
      const getEnriched = vi
        .spyOn(TrusteeMatchVerificationUseCase.prototype, 'getEnrichedVerification')
        .mockResolvedValue({ ...sampleOrder, affectedCaseIds: [] });

      await new TrusteeMatchVerificationController().handleRequest(context);

      expect(getEnriched).toHaveBeenCalledWith(context, 'verification-1', 'trustee-a');
    });

    test('should pass an undefined trusteeId when the query parameter is absent', async () => {
      context.request.params = { id: 'verification-1' };
      context.request.query = {};
      const getEnriched = vi
        .spyOn(TrusteeMatchVerificationUseCase.prototype, 'getEnrichedVerification')
        .mockResolvedValue({ ...sampleOrder, affectedCaseIds: [] });

      await new TrusteeMatchVerificationController().handleRequest(context);

      expect(getEnriched).toHaveBeenCalledWith(context, 'verification-1', undefined);
    });
  });

  describe('PATCH', () => {
    beforeEach(() => {
      context.request.method = 'PATCH';
      context.request.params = { id: 'verification-1' };
      context.request.body = { action: 'approve', resolvedTrusteeId: 'trustee-001' };
      context.session.user.roles = [CamsRole.DataVerifier];
    });

    test('should return 401 when user does not have DataVerifier role', async () => {
      context.session.user.roles = [];

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Unauthorized');
    });

    test('should call useCase.approveVerification and return 204', async () => {
      vi.spyOn(TrusteeMatchVerificationUseCase.prototype, 'approveVerification').mockResolvedValue(
        undefined,
      );

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(TrusteeMatchVerificationUseCase.prototype.approveVerification).toHaveBeenCalledWith(
        context,
        'verification-1',
        'trustee-001',
      );
      expect(response.statusCode).toBe(204);
    });

    test('should call useCase.scoreManualCandidate and return the enriched verification', async () => {
      context.request.body = { action: 'score-manual-candidate', trusteeId: 'trustee-manual' };
      const enriched = { ...sampleOrder, affectedCaseIds: [] };
      vi.spyOn(TrusteeMatchVerificationUseCase.prototype, 'scoreManualCandidate').mockResolvedValue(
        enriched,
      );

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(TrusteeMatchVerificationUseCase.prototype.scoreManualCandidate).toHaveBeenCalledWith(
        context,
        'verification-1',
        'trustee-manual',
      );
      expect(response.statusCode).toBe(200);
      expect(response.body.data).toEqual(enriched);
    });

    test('should throw BadRequestError when trusteeId is missing for score-manual-candidate', async () => {
      context.request.body = { action: 'score-manual-candidate' };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing trusteeId.');
    });

    test('should throw BadRequestError when trusteeId is not a string for score-manual-candidate', async () => {
      // The request body is untyped JSON over the wire - `!body.trusteeId` alone only rejects
      // falsy values, so a truthy non-string (e.g. an object, used to probe for operator
      // injection in a downstream repo query) would otherwise reach the use case unchecked.
      context.request.body = {
        action: 'score-manual-candidate',
        trusteeId: { $ne: null },
      };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing trusteeId.');
    });

    test('should throw BadRequestError when trusteeId is an empty string for score-manual-candidate', async () => {
      // A `typeof` check alone passes an empty string through - it is a string, just not one
      // that identifies any trustee - so the empty-falsy check must also run.
      context.request.body = { action: 'score-manual-candidate', trusteeId: '' };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing trusteeId.');
    });

    test('should throw BadRequestError for reject action since rejection is no longer supported', async () => {
      context.request.body = { action: 'reject', reason: 'Not the right trustee' };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing or invalid action.');
    });

    test('should throw BadRequestError when id is missing', async () => {
      context.request.params = {};

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing verification ID.');
    });

    test('should throw BadRequestError when resolvedTrusteeId is missing for approve', async () => {
      context.request.body = { action: 'approve' };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing resolvedTrusteeId.');
    });

    test('should throw BadRequestError when resolvedTrusteeId is not a string for approve', async () => {
      context.request.body = {
        action: 'approve',
        resolvedTrusteeId: { $ne: null },
      };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing resolvedTrusteeId.');
    });

    test('should throw BadRequestError when resolvedTrusteeId is an empty string for approve', async () => {
      context.request.body = { action: 'approve', resolvedTrusteeId: '' };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing resolvedTrusteeId.');
    });

    test('should throw BadRequestError for missing action', async () => {
      context.request.body = {};

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing or invalid action.');
    });

    test('should throw BadRequestError for unrecognized action', async () => {
      context.request.body = { action: 'unknown' };

      const controller = new TrusteeMatchVerificationController();

      await expect(controller.handleRequest(context)).rejects.toThrow('Missing or invalid action.');
    });
  });

  test('should throw BadRequestError for unsupported method', async () => {
    context.request.method = 'DELETE';

    const controller = new TrusteeMatchVerificationController();

    await expect(controller.handleRequest(context)).rejects.toThrow('Unsupported method.');
  });

  describe('GET by ID - manual trustee name resolution', () => {
    function mockFindById(order: TrusteeMatchVerification) {
      vi.spyOn(factory, 'getTrusteeMatchVerificationRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          findById: vi.fn().mockResolvedValue(order),
        }),
      );
    }

    test('should resolve the trustee name when an approved task has none', async () => {
      const approvedOrder: TrusteeMatchVerification = {
        ...sampleOrder,
        status: 'approved',
        resolvedTrusteeId: 'manual-trustee-999',
      };

      context.request.params = { id: approvedOrder.id };
      mockFindById(approvedOrder);

      const manualTrustee = {
        trusteeId: 'manual-trustee-999',
        name: 'Manually Selected Trustee',
        public: {
          address: {
            address1: '789 Manual St',
            city: 'Seattle',
            state: 'WA',
            zipCode: '98101',
            countryCode: 'US',
          },
        },
      };

      vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          read: vi.fn().mockImplementation((id: string) => {
            if (id === 'manual-trustee-999') {
              return Promise.resolve(manualTrustee);
            }
            return Promise.resolve(mockTrustee);
          }),
        }),
      );
      vi.spyOn(factory, 'getTrusteeAppointmentsRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          getTrusteeAppointments: vi.fn().mockResolvedValue(mockAppointments),
        }),
      );
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);
      const data = response.body.data as TrusteeMatchVerification;

      expect(data.resolvedTrusteeId).toBe('manual-trustee-999');
      expect(data.resolvedTrusteeName).toBe('Manually Selected Trustee');
    });

    test('should fallback to trusteeId when manual trustee name resolution fails', async () => {
      const approvedOrder: TrusteeMatchVerification = {
        ...sampleOrder,
        status: 'approved',
        resolvedTrusteeId: 'manual-trustee-999',
      };

      context.request.params = { id: approvedOrder.id };
      mockFindById(approvedOrder);

      vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          read: vi.fn().mockRejectedValue(new Error('Trustee not found')),
        }),
      );
      vi.spyOn(factory, 'getTrusteeAppointmentsRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          getTrusteeAppointments: vi.fn().mockResolvedValue([]),
        }),
      );
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);
      const data = response.body.data as TrusteeMatchVerification;

      expect(data.resolvedTrusteeId).toBe('manual-trustee-999');
      expect(data.resolvedTrusteeName).toBeUndefined();
    });

    test('should not attempt name resolution when resolvedTrusteeName is already provided', async () => {
      const approvedOrder: TrusteeMatchVerification = {
        ...sampleOrder,
        status: 'approved',
        resolvedTrusteeId: 'manual-trustee-999',
        resolvedTrusteeName: 'Already Resolved Name',
      };

      context.request.params = { id: approvedOrder.id };
      mockFindById(approvedOrder);
      const readSpy = vi.fn();
      vi.spyOn(factory, 'getTrusteesRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), { read: readSpy }),
      );
      vi.spyOn(factory, 'getTrusteeAppointmentsRepository').mockReturnValue(
        Object.assign(new MockMongoRepository(), {
          getTrusteeAppointments: vi.fn().mockResolvedValue([]),
        }),
      );
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);
      const data = response.body.data as TrusteeMatchVerification;

      expect(data.resolvedTrusteeName).toBe('Already Resolved Name');
      expect(readSpy).not.toHaveBeenCalledWith('manual-trustee-999');
    });
  });

  describe('GET list - court name enrichment', () => {
    test('should enrich verification order with court name from court lookup', async () => {
      const orderWithoutCourtName: TrusteeMatchVerification = {
        ...sampleOrder,
        courtName: undefined,
      };

      mockVerificationRepo([orderWithoutCourtName]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].courtName).toBe('Test Court - Division A');
    });

    test('should handle court lookup by divisionCode from caseId', async () => {
      const orderWithComplexCaseId: TrusteeMatchVerification = {
        ...sampleOrder,
        caseId: '081-12-34567',
        courtId: 'someOtherCourtId',
        courtName: undefined,
      };

      mockVerificationRepo([orderWithComplexCaseId]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].courtName).toBe('Test Court - Division A');
    });

    test('should fallback to courtId lookup when divisionCode extraction fails', async () => {
      const orderWithInvalidCaseId: TrusteeMatchVerification = {
        ...sampleOrder,
        caseId: 'invalid-case-id',
        courtId: '081',
        courtName: undefined,
      };

      mockVerificationRepo([orderWithInvalidCaseId]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].courtName).toBe('Test Court - Division A');
    });

    test('should leave courtName undefined when court lookup fails', async () => {
      const orderWithUnknownCourt: TrusteeMatchVerification = {
        ...sampleOrder,
        courtId: '999',
        courtName: undefined,
      };

      mockVerificationRepo([orderWithUnknownCourt]);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);

      const controller = new TrusteeMatchVerificationController();
      const response = await controller.handleRequest(context);

      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].courtName).toBeUndefined();
    });
  });
});
