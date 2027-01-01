import { vi, Mock } from 'vitest';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext, getTheThrownError } from '../../testing/testing-utilities';
import MockData from '@common/cams/test-utilities/mock-data';
import { TrusteesUseCase } from './trustees';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { getCamsUserReference } from '@common/cams/session';
import { BadRequestError } from '../../common-errors/bad-request';
import { CamsError } from '../../common-errors/cams-error';
import { NotFoundError } from '../../common-errors/not-found-error';
import { FIELD_VALIDATION_MESSAGES } from '@common/cams/validation-messages';
import { CourtsUseCase } from '../courts/courts';
import { CourtDivisionDetails } from '@common/cams/courts';
import factory from '../../factory';
import { TrusteeChangeNotificationEvent } from '@common/cams/dataflow-events';
import { TrusteeInput } from '@common/cams/trustees';
import { PublicContactInformation, TypedPhoneNumber } from '@common/cams/contact';
import { BankruptcySoftwareProfile } from '@common/cams/bankruptcy-software';

describe('TrusteesUseCase tests', () => {
  let context: ApplicationContext;
  let trusteesUseCase: TrusteesUseCase;

  const TEST_COMPANY_NAME = 'Test Company LLC';
  const UPDATED_COMPANY_NAME = 'Updated Company LLC';

  describe('createTrustee', () => {
    beforeEach(async () => {
      vi.restoreAllMocks();
      context = await createMockApplicationContext();
      trusteesUseCase = new TrusteesUseCase(context);
    });

    test('should create a trustee', async () => {
      const trustee = MockData.getTrusteeInput();
      const userRef = getCamsUserReference(context.session.user);

      const createTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrustee')
        .mockResolvedValue(
          MockData.getTrustee({ ...trustee, createdBy: userRef, updatedBy: userRef }),
        );
      const trusteeHistorySpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      const actual = await trusteesUseCase.createTrustee(context, trustee);
      expect(createTrusteeSpy).toHaveBeenCalledWith(trustee, userRef);

      expect(trusteeHistorySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          trusteeId: actual.trusteeId,
          documentType: 'AUDIT_NAME',
          after: actual.name,
          createdBy: userRef,
        }),
      );
      expect(trusteeHistorySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          trusteeId: actual.trusteeId,
          documentType: 'AUDIT_PUBLIC_CONTACT',
          after: actual.public,
          createdBy: userRef,
        }),
      );
      expect(trusteeHistorySpy).not.toHaveBeenCalledWith(
        expect.objectContaining({
          createdBy: context.session.user,
        }),
      );
    });

    test('should create a trustee with company name in public contact information', async () => {
      const trusteeWithCompany = MockData.getTrusteeInput({
        public: {
          ...MockData.getTrusteeInput().public,
          companyName: TEST_COMPANY_NAME,
        },
      });
      const userRef = getCamsUserReference(context.session.user);

      const createdTrustee = MockData.getTrustee({
        ...trusteeWithCompany,
        createdBy: userRef,
        updatedBy: userRef,
      });

      vi.spyOn(MockMongoRepository.prototype, 'createTrustee').mockResolvedValue(createdTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const actual = await trusteesUseCase.createTrustee(context, trusteeWithCompany);

      expect(actual.public.companyName).toEqual(TEST_COMPANY_NAME);
      expect(MockMongoRepository.prototype.createTrustee).toHaveBeenCalledWith(
        expect.objectContaining({
          public: expect.objectContaining({
            companyName: TEST_COMPANY_NAME,
          }),
        }),
        userRef,
      );
    });

    test('should create a trustee without company name (optional field)', async () => {
      const trustee = MockData.getTrusteeInput();
      const userRef = getCamsUserReference(context.session.user);

      vi.spyOn(MockMongoRepository.prototype, 'createTrustee').mockResolvedValue(
        MockData.getTrustee({ ...trustee, createdBy: userRef, updatedBy: userRef }),
      );
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const actual = await trusteesUseCase.createTrustee(context, trustee);

      expect(actual.public.companyName).toBeUndefined();
    });

    test('should store an untyped phone sent by an older page as the Office number', async () => {
      const { phones: _phones, ...contact } = MockData.getPublicContact();
      const trustee = MockData.getTrusteeInput({
        public: { ...contact, phone: { number: '202-555-0100' } } as PublicContactInformation,
      });
      const createSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrustee')
        .mockResolvedValue(MockData.getTrustee());
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      await trusteesUseCase.createTrustee(context, trustee);

      expect(createSpy.mock.calls[0][0].public).toEqual({
        ...contact,
        phones: [{ number: '202-555-0100', type: 'office' }],
      });
    });

    test('should throw BadRequestError for invalid trustee input', async () => {
      const invalidTrustee = { ...MockData.getTrusteeInput(), firstName: '' };

      await expect(trusteesUseCase.createTrustee(context, invalidTrustee)).rejects.toThrow(
        BadRequestError,
      );
    });

    test('should throw error when repository create fails', async () => {
      const trustee = MockData.getTrusteeInput();
      const repositoryError = new CamsError('Test-Module', {
        message: 'Database connection failed',
      });

      vi.spyOn(MockMongoRepository.prototype, 'createTrustee').mockRejectedValue(repositoryError);

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.createTrustee(context, trustee),
      );
      expect(actualError.isCamsError).toBe(true);
      expect(actualError.message).toEqual('Database connection failed');
    });

    test('should throw error when history creation fails', async () => {
      const trustee = MockData.getTrusteeInput();
      const userRef = getCamsUserReference(context.session.user);
      const historyError = new Error('History creation failed');

      vi.spyOn(MockMongoRepository.prototype, 'createTrustee').mockResolvedValue(
        MockData.getTrustee({ ...trustee, createdBy: userRef, updatedBy: userRef }),
      );
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockRejectedValue(
        historyError,
      );

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.createTrustee(context, trustee),
      );
      expect(actualError.isCamsError).toBe(true);
    });
  });

  describe('listTrustees', () => {
    const mockCourts: CourtDivisionDetails[] = [
      {
        officeName: 'Manhattan',
        officeCode: '081',
        courtId: 'court-1',
        courtName: 'Southern District of New York',
        courtDivisionCode: '081',
        courtDivisionName: 'Manhattan',
        groupDesignator: 'NY',
        regionId: '02',
        regionName: 'Region 2',
      },
    ];

    beforeEach(async () => {
      vi.restoreAllMocks();
      context = await createMockApplicationContext();
      trusteesUseCase = new TrusteesUseCase(context);
      vi.spyOn(CourtsUseCase.prototype, 'getCourts').mockResolvedValue(mockCourts);
    });

    test('should return TrusteeListItem[] with appointments attached per trustee', async () => {
      const trustee1 = MockData.getTrustee({ trusteeId: 'trustee-1', name: 'Bravo' });
      const trustee2 = MockData.getTrustee({ trusteeId: 'trustee-2', name: 'Alpha' });
      const appt1 = MockData.getTrusteeAppointment({ trusteeId: 'trustee-1' });
      const appt2 = MockData.getTrusteeAppointment({ trusteeId: 'trustee-2' });

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([
        trustee1,
        trustee2,
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        appt1,
        appt2,
      ]);

      const result = await trusteesUseCase.listTrustees(context);

      expect(result).toHaveLength(2);
      const alpha = result.find((r) => r.trusteeId === 'trustee-2');
      const bravo = result.find((r) => r.trusteeId === 'trustee-1');
      expect(alpha?.appointments).toHaveLength(1);
      expect(bravo?.appointments).toHaveLength(1);
    });

    test('should enrich appointments with courtName and courtDivisionName from courts lookup', async () => {
      const trusteeId = 'trustee-enrich';
      const trustee = MockData.getTrustee({ trusteeId });
      const appt = MockData.getTrusteeAppointment({
        trusteeId,
        courtId: 'court-1',
        divisionCode: '081',
      });

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([trustee]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        appt,
      ]);

      const result = await trusteesUseCase.listTrustees(context);

      expect(result[0].appointments[0].courtName).toBe('Southern District of New York');
      expect(result[0].appointments[0].courtDivisionName).toBe('Manhattan');
    });

    test('should set courtName to undefined when courtId has no matching court', async () => {
      const trusteeId = 'trustee-unknown-court';
      const trustee = MockData.getTrustee({ trusteeId });
      const appt = MockData.getTrusteeAppointment({ trusteeId, courtId: 'unknown-court' });

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([trustee]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        appt,
      ]);

      const result = await trusteesUseCase.listTrustees(context);

      expect(result[0].appointments[0].courtName).toBeUndefined();
    });

    test('should set courtDivisionName to undefined when the appointment has no divisionCode', async () => {
      const trusteeId = 'trustee-no-division-code';
      const trustee = MockData.getTrustee({ trusteeId });
      const appt = MockData.getTrusteeAppointment({
        trusteeId,
        courtId: 'court-1',
        divisionCode: undefined,
      });

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([trustee]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        appt,
      ]);

      const result = await trusteesUseCase.listTrustees(context);

      expect(result[0].appointments[0].courtDivisionName).toBeUndefined();
    });

    test('should give trustees with no matching appointments an empty appointments array', async () => {
      const trustee = MockData.getTrustee({ trusteeId: 'trustee-no-appts' });

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([trustee]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([]);

      const result = await trusteesUseCase.listTrustees(context);

      expect(result).toHaveLength(1);
      expect(result[0].appointments).toEqual([]);
    });

    test('should return trustees sorted by lastName ascending, then firstName as tiebreaker (case-insensitive)', async () => {
      const trusteeC = MockData.getTrustee({
        trusteeId: 'id-c',
        firstName: 'Zara',
        lastName: 'Adams',
      });
      const trusteeA = MockData.getTrustee({
        trusteeId: 'id-a',
        firstName: 'Alice',
        lastName: 'carter',
      });
      const trusteeB = MockData.getTrustee({
        trusteeId: 'id-b',
        firstName: 'bob',
        lastName: 'Adams',
      });

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([
        trusteeC,
        trusteeA,
        trusteeB,
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([]);

      const result = await trusteesUseCase.listTrustees(context);

      expect(result.map((r) => r.lastName)).toEqual(['Adams', 'Adams', 'carter']);
      expect(result.map((r) => r.firstName)).toEqual(['bob', 'Zara', 'Alice']);
    });

    test('should filter to only active trustees when status is active', async () => {
      const activeTrustee = MockData.getTrustee({ trusteeId: 'active-1' });
      const inactiveTrustee = MockData.getTrustee({ trusteeId: 'inactive-1' });
      const activeAppt = MockData.getTrusteeAppointment({
        trusteeId: 'active-1',
        status: 'active',
      });

      vi.spyOn(MockMongoRepository.prototype, 'getTrusteeIdsByStatuses').mockResolvedValue([
        'active-1',
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([
        activeTrustee,
        inactiveTrustee,
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        activeAppt,
      ]);

      const result = await trusteesUseCase.listTrustees(context, { status: 'active' });

      expect(result).toHaveLength(1);
      expect(result[0].trusteeId).toBe('active-1');
    });

    test('should filter to only inactive trustees when status is inactive', async () => {
      const activeTrustee = MockData.getTrustee({ trusteeId: 'active-1' });
      const inactiveTrustee = MockData.getTrustee({ trusteeId: 'inactive-1' });
      const inactiveAppt = MockData.getTrusteeAppointment({
        trusteeId: 'inactive-1',
        status: 'deceased',
      });

      vi.spyOn(MockMongoRepository.prototype, 'getTrusteeIdsByStatuses').mockResolvedValue([
        'inactive-1',
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([
        activeTrustee,
        inactiveTrustee,
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        inactiveAppt,
      ]);

      const result = await trusteesUseCase.listTrustees(context, { status: 'inactive' });

      expect(result).toHaveLength(1);
      expect(result[0].trusteeId).toBe('inactive-1');
      expect(MockMongoRepository.prototype.getTrusteeIdsByStatuses).toHaveBeenCalledWith(
        expect.arrayContaining([
          'inactive',
          'voluntarily-suspended',
          'involuntarily-suspended',
          'deceased',
          'resigned',
          'terminated',
          'removed',
        ]),
      );
    });

    test('should filter appointments by status when a trustee has mixed-status appointments', async () => {
      const trustee = MockData.getTrustee({ trusteeId: 'mixed-1' });
      const activeAppt = MockData.getTrusteeAppointment({ trusteeId: 'mixed-1', status: 'active' });
      const removedAppt = MockData.getTrusteeAppointment({
        trusteeId: 'mixed-1',
        status: 'removed',
      });

      vi.spyOn(MockMongoRepository.prototype, 'getTrusteeIdsByStatuses').mockResolvedValue([
        'mixed-1',
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([trustee]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        activeAppt,
        removedAppt,
      ]);

      const result = await trusteesUseCase.listTrustees(context, { status: 'active' });

      expect(result).toHaveLength(1);
      expect(result[0].appointments).toHaveLength(1);
      expect(result[0].appointments[0].status).toBe('active');
    });

    test('should return all trustees when status is all', async () => {
      const trustee1 = MockData.getTrustee({ trusteeId: 't1' });
      const trustee2 = MockData.getTrustee({ trusteeId: 't2' });
      const appt1 = MockData.getTrusteeAppointment({ trusteeId: 't1', status: 'active' });
      const appt2 = MockData.getTrusteeAppointment({ trusteeId: 't2', status: 'resigned' });

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockResolvedValue([
        trustee1,
        trustee2,
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        appt1,
        appt2,
      ]);

      const result = await trusteesUseCase.listTrustees(context, { status: 'all' });

      expect(result).toHaveLength(2);
    });

    test('should handle repository error during list operation', async () => {
      const repositoryError = new Error('Database error');

      vi.spyOn(MockMongoRepository.prototype, 'listTrustees').mockRejectedValue(repositoryError);

      const actualError = await getTheThrownError(() => trusteesUseCase.listTrustees(context));
      expect(actualError.isCamsError).toBe(true);
    });
  });

  describe('listTrusteeHistory', () => {
    beforeEach(async () => {
      vi.restoreAllMocks();
      context = await createMockApplicationContext();
      trusteesUseCase = new TrusteesUseCase(context);
    });

    test('should return trustee history', async () => {
      const trusteeId = 'trustee-123';
      const mockHistory = [...MockData.getTrusteeHistory(), ...MockData.getTrusteeHistory()];
      vi.spyOn(MockMongoRepository.prototype, 'listTrusteeHistory').mockResolvedValue(mockHistory);

      const result = await trusteesUseCase.listTrusteeHistory(context, trusteeId);

      expect(result).toEqual(mockHistory);
    });

    test('should handle repository error during history list operation', async () => {
      const trusteeId = 'trustee-123';
      const repositoryError = new Error('History fetch failed');

      vi.spyOn(MockMongoRepository.prototype, 'listTrusteeHistory').mockRejectedValue(
        repositoryError,
      );

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.listTrusteeHistory(context, trusteeId),
      );
      expect(actualError.isCamsError).toBe(true);
    });
  });

  describe('getTrustee', () => {
    beforeEach(async () => {
      vi.restoreAllMocks();
      context = await createMockApplicationContext();
      trusteesUseCase = new TrusteesUseCase(context);
    });

    test('should return a single trustee', async () => {
      const trusteeId = 'trustee-123';
      const mockTrustee = MockData.getTrustee();
      const mockStaff = [MockData.getTrusteeStaff({ trusteeId })];

      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(mockTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'getTrusteeStaff').mockResolvedValue(mockStaff);

      const result = await trusteesUseCase.getTrustee(context, trusteeId);

      expect(result).toEqual({ ...mockTrustee, staff: mockStaff });
    });

    test('should handle repository error when trustee not found', async () => {
      const trusteeId = 'non-existent-trustee';
      const repositoryError = new Error('Trustee not found');

      vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(repositoryError);

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.getTrustee(context, trusteeId),
      );
      expect(actualError.isCamsError).toBe(true);
    });
  });

  describe('updateTrustee', () => {
    beforeEach(async () => {
      vi.restoreAllMocks();
      context = await createMockApplicationContext();
      trusteesUseCase = new TrusteesUseCase(context);
    });

    const trusteeId = 'trustee-123';
    let existingTrustee: ReturnType<typeof MockData.getTrustee>;
    let userRef: ReturnType<typeof getCamsUserReference>;

    beforeEach(() => {
      existingTrustee = MockData.getTrustee();
      userRef = getCamsUserReference(context.session.user);
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(existingTrustee);
    });

    test('should update trustee and create name history when name changes', async () => {
      const updatedBy = getCamsUserReference(context.session.user);
      const updatedName = 'Updated Trustee Name';
      const updateData = { name: updatedName };
      const updatedTrustee = { ...existingTrustee, name: updatedName };

      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();
      const completeTraceSpy = vi.spyOn(context.observability, 'completeTrace');

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);
      expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, updatedBy);
      expect(updateTrusteeSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ updatedBy: context.session.user }),
      );

      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_NAME',
          trusteeId,
          before: existingTrustee.name,
          after: updatedName,
          updatedBy,
          updatedOn: expect.any(String),
        }),
      );
      expect(completeTraceSpy).toHaveBeenCalledWith(
        expect.anything(),
        'Trustee Name Edited',
        expect.objectContaining({ success: true }),
        { logger: context.logger },
      );
      expect(historyCreateSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ updatedBy: context.session.user }),
      );
    });

    test('should update trustee and create public contact history when public contact changes', async () => {
      const updatedBy = getCamsUserReference(context.session.user);
      const newPublicContact = MockData.getPublicContact();
      const updateData = { public: newPublicContact };
      const updatedTrustee = { ...existingTrustee, public: newPublicContact };

      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);
      expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, updatedBy);
      expect(updateTrusteeSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ updatedBy: context.session.user }),
      );
      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_PUBLIC_CONTACT',
          trusteeId,
          before: existingTrustee.public,
          after: newPublicContact,
        }),
      );
    });

    test('should record a change to only the public Fax number in the trustee history', async () => {
      const office: TypedPhoneNumber = { number: '202-555-0100', type: 'office' };
      const fax: TypedPhoneNumber = { number: '202-555-0101', extension: '3', type: 'fax' };
      const before = MockData.getPublicContact({ phones: [office] });
      const after = { ...before, phones: [office, fax] };
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
        ...existingTrustee,
        public: before,
      });
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue({
        ...existingTrustee,
        public: after,
      });
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, { public: after });

      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ documentType: 'AUDIT_PUBLIC_CONTACT', before, after }),
      );
    });

    describe('public number stored or sent as one untyped phone', () => {
      const untyped = { number: '202-555-0100', extension: '12' };
      const office: TypedPhoneNumber = { ...untyped, type: 'office' };
      const { phones: _phones, ...contact } = MockData.getPublicContact();
      const typedContact = { ...contact, phones: [office] };
      const untypedContact = { ...contact, phone: untyped } as PublicContactInformation;

      function mockSave(stored: PublicContactInformation) {
        vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue({
          ...existingTrustee,
          public: stored,
        });
        return {
          updateSpy: vi
            .spyOn(MockMongoRepository.prototype, 'updateTrustee')
            .mockResolvedValue({ ...existingTrustee, public: typedContact }),
          historySpy: vi
            .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
            .mockResolvedValue(),
        };
      }

      test('should save an untyped phone sent by an older page as the Office number', async () => {
        const { updateSpy } = mockSave(typedContact);

        await trusteesUseCase.updateTrustee(context, trusteeId, { public: untypedContact });

        expect(updateSpy).toHaveBeenCalledWith(
          trusteeId,
          { ...existingTrustee, public: typedContact },
          expect.anything(),
        );
      });

      test('should not record a change when an untyped phone is saved as the same Office number', async () => {
        const { updateSpy, historySpy } = mockSave(untypedContact);

        await trusteesUseCase.updateTrustee(context, trusteeId, { public: typedContact });

        expect(updateSpy).toHaveBeenCalledWith(
          trusteeId,
          { ...existingTrustee, public: typedContact },
          expect.anything(),
        );
        expect(historySpy).not.toHaveBeenCalled();
      });

      const withoutOffice: [string, PublicContactInformation][] = [
        ['an untyped phone', untypedContact],
        ['an empty phone list', { ...contact, phones: [] }],
        ['no phone', { ...contact } as PublicContactInformation],
      ];
      const patchesWithoutPublic: [string, Partial<TrusteeInput>][] = [
        ['no changes', {}],
        ['only a name', { name: 'New Name' }],
        [
          'Zoom information',
          {
            zoomInfo: {
              link: 'https://zoom.us/j/1234567890',
              phone: '555-555-0000',
              meetingId: '123456789',
              passcode: '1111111111',
            },
          },
        ],
        ['internal contact', { internal: { email: 'internal@example.com' } }],
      ];
      test.each(
        withoutOffice.flatMap(([shape, stored]) =>
          patchesWithoutPublic.map(([change, patch]) => ({ shape, stored, change, patch })),
        ),
      )('should save $change for a trustee stored with $shape', async ({ stored, patch }) => {
        const { updateSpy } = mockSave(stored);

        await trusteesUseCase.updateTrustee(context, trusteeId, patch);

        expect(updateSpy).toHaveBeenCalledWith(
          trusteeId,
          expect.objectContaining({ ...patch, public: stored }),
          expect.anything(),
        );
      });

      test('should reject public contact with no Office number', async () => {
        const { updateSpy, historySpy } = mockSave(typedContact);

        await expect(
          trusteesUseCase.updateTrustee(context, trusteeId, { public: { ...contact } }),
        ).rejects.toThrow('An Office number is required');
        expect(updateSpy).not.toHaveBeenCalled();
        expect(historySpy).not.toHaveBeenCalled();
      });
    });

    test('should track a Phone Number Added event for each phone added to internal contact', async () => {
      existingTrustee.internal = {
        phones: [{ type: 'direct', number: '555-000-0001' }],
      };
      const updatedInternal: { phones: TypedPhoneNumber[] } = {
        phones: [
          { type: 'direct', number: '555-000-0001' },
          { type: 'home', number: '555-000-0002' },
          { type: 'fax', number: '555-000-0003' },
        ],
      };
      const updateData = { internal: updatedInternal };
      const updatedTrustee = { ...existingTrustee, internal: updatedInternal };

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();
      const completeTraceSpy = vi.spyOn(context.observability, 'completeTrace');

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      const phoneAddedCalls = completeTraceSpy.mock.calls.filter(
        (call) => call[1] === 'Phone Number Added',
      );
      expect(phoneAddedCalls).toHaveLength(2);
      phoneAddedCalls.forEach((call) => {
        expect(call[2]).toEqual(
          expect.objectContaining({ success: true, properties: { contactType: 'internal' } }),
        );
        expect(call[3]).toEqual({ logger: context.logger });
      });
    });

    test('should not track a Phone Number Added event when phones are removed', async () => {
      existingTrustee.internal = {
        phones: [
          { type: 'direct', number: '555-000-0001' },
          { type: 'home', number: '555-000-0002' },
        ],
      };
      const updatedInternal = { phones: [{ type: 'direct' as const, number: '555-000-0001' }] };
      const updateData = { internal: updatedInternal };
      const updatedTrustee = { ...existingTrustee, internal: updatedInternal };

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();
      const completeTraceSpy = vi.spyOn(context.observability, 'completeTrace');

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      const phoneAddedCalls = completeTraceSpy.mock.calls.filter(
        (call) => call[1] === 'Phone Number Added',
      );
      expect(phoneAddedCalls).toHaveLength(0);
    });

    test('should update trustee public contact with company name', async () => {
      const updatedBy = getCamsUserReference(context.session.user);
      const newPublicContact = {
        ...MockData.getPublicContact(),
        companyName: UPDATED_COMPANY_NAME,
      };
      const updateData = { public: newPublicContact };
      const updatedTrustee = { ...existingTrustee, public: newPublicContact };

      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(updatedTrustee.public.companyName).toEqual(UPDATED_COMPANY_NAME);
      expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, updatedBy);
      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_PUBLIC_CONTACT',
          trusteeId,
          before: existingTrustee.public,
          after: expect.objectContaining({
            companyName: UPDATED_COMPANY_NAME,
          }),
        }),
      );
    });

    test.each([
      ['empty string', '', ''],
      ['null', null, undefined],
      ['undefined', undefined, undefined],
    ])(
      'should update trustee public contact with website cleared (%s)',
      async (_label, website, expectedPatchedWebsite) => {
        const updatedBy = getCamsUserReference(context.session.user);
        const newPublicContact = {
          ...MockData.getPublicContact(),
          website,
        };
        const updateData = { public: newPublicContact };
        const updatedTrustee = { ...existingTrustee, public: newPublicContact };

        // patchNestedObject (trustees.ts) strips null/undefined nested properties but keeps
        // empty strings, so the payload actually sent to the repository omits `website` for the
        // null/undefined cases even though the test's own `newPublicContact` fixture still has it.
        const expectedPatchedPublicContact = { ...newPublicContact };
        if (expectedPatchedWebsite === undefined) {
          delete (expectedPatchedPublicContact as { website?: string }).website;
        } else {
          expectedPatchedPublicContact.website = expectedPatchedWebsite;
        }

        const updateTrusteeSpy = vi
          .spyOn(MockMongoRepository.prototype, 'updateTrustee')
          .mockResolvedValue(updatedTrustee);
        vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

        await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

        expect(updateTrusteeSpy).toHaveBeenCalledWith(
          trusteeId,
          { ...existingTrustee, public: expectedPatchedPublicContact },
          updatedBy,
        );
      },
    );

    test('should throw BadRequestError when public contact website is an invalid non-empty string', async () => {
      const newPublicContact = {
        ...MockData.getPublicContact(),
        website: 'not a valid website!!',
      };
      const updateData = { public: newPublicContact };

      const error = await getTheThrownError(() =>
        trusteesUseCase.updateTrustee(context, trusteeId, updateData),
      );
      expect(error.isCamsError).toBe(true);
      expect(error.message).toContain(FIELD_VALIDATION_MESSAGES.WEBSITE);
    });

    test('should update trustee and create internal contact history when internal contact changes', async () => {
      const updatedBy = getCamsUserReference(context.session.user);
      const newInternalContact = MockData.getContactInformation();
      const updateData = { internal: newInternalContact };
      const updatedTrustee = { ...existingTrustee, internal: newInternalContact };

      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);
      expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, updatedBy);
      expect(updateTrusteeSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ updatedBy: context.session.user }),
      );
      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_INTERNAL_CONTACT',
          trusteeId,
          before: existingTrustee.internal,
          after: newInternalContact,
        }),
      );
    });

    test('should update trustee and create banks history when banks change', async () => {
      const updatedBy = getCamsUserReference(context.session.user);
      const trusteeWithSoftware = MockData.getTrustee({
        softwareId: 'sw-axos',
        banks: ['bank-old'],
      });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithSoftware);
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: 'sw-axos',
        documentType: 'BANKRUPTCY_SOFTWARE',
        name: 'Axos',
        status: 'active',
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
        associatedBanks: [
          { bankId: 'bank-old', bankName: 'Old Bank', status: 'active' },
          { bankId: 'bank-a', bankName: 'Bank A', status: 'active' },
          { bankId: 'bank-b', bankName: 'Bank B', status: 'active' },
        ],
      });

      const newBanks = ['bank-a', 'bank-b'];
      const updateData = { banks: newBanks };
      const updatedTrustee = { ...trusteeWithSoftware, banks: newBanks };

      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);
      expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, updatedBy);
      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_BANKS',
          trusteeId,
          before: ['Old Bank'],
          after: ['Bank A', 'Bank B'],
        }),
      );
    });

    test('should update trustee and create software history with resolved names when softwareId changes', async () => {
      const updatedBy = getCamsUserReference(context.session.user);
      const newSoftwareId = 'sw-new';
      const updateData = { softwareId: newSoftwareId };
      const updatedTrustee = { ...existingTrustee, softwareId: newSoftwareId };

      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: newSoftwareId,
        documentType: 'BANKRUPTCY_SOFTWARE',
        name: 'New Software',
        status: 'active',
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
      });

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);
      expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, updatedBy);
      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_SOFTWARE',
          trusteeId,
          before: undefined,
          after: 'New Software',
        }),
      );
    });

    test('should use raw softwareId as audit before-value when previous software is not found (404)', async () => {
      const oldSoftwareId = 'sw-old-gone';
      const newSoftwareId = 'sw-new';
      const trusteeWithOldSoftware = MockData.getTrustee({ softwareId: oldSoftwareId });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithOldSoftware);

      // loadAndValidateSoftware looks up newSoftwareId first, then resolveSoftwareName looks up oldSoftwareId
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById')
        .mockResolvedValueOnce({
          id: newSoftwareId,
          documentType: 'BANKRUPTCY_SOFTWARE',
          name: 'New Software',
          status: 'active',
          updatedOn: '2024-01-01T00:00:00.000Z',
          updatedBy: { id: 'user-1', name: 'User One' },
        })
        .mockRejectedValueOnce(
          new NotFoundError('BANKRUPTCY-SOFTWARE-MONGO-REPOSITORY', {
            message: 'No matching item found.',
          }),
        );

      const updatedTrustee = { ...trusteeWithOldSoftware, softwareId: newSoftwareId };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, { softwareId: newSoftwareId });

      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_SOFTWARE',
          before: oldSoftwareId,
          after: 'New Software',
        }),
      );
    });

    test('should propagate non-404 error from resolveSoftwareName', async () => {
      const oldSoftwareId = 'sw-old';
      const newSoftwareId = 'sw-new';
      const trusteeWithOldSoftware = MockData.getTrustee({ softwareId: oldSoftwareId });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithOldSoftware);

      const operationalError = new CamsError('BANKRUPTCY-SOFTWARE-MONGO-REPOSITORY', {
        status: 500,
        message: 'Internal database error.',
      });
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockRejectedValue(
        operationalError,
      );

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.updateTrustee(context, trusteeId, { softwareId: newSoftwareId }),
      );
      expect(actualError.isCamsError).toBe(true);
    });

    test('should resolve previous software name when softwareId changes and old software exists', async () => {
      const oldSoftwareId = 'sw-old';
      const newSoftwareId = 'sw-new';
      const trusteeWithOldSoftware = MockData.getTrustee({ softwareId: oldSoftwareId });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithOldSoftware);

      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById')
        .mockResolvedValueOnce({
          id: newSoftwareId,
          documentType: 'BANKRUPTCY_SOFTWARE',
          name: 'New Software',
          status: 'active',
          updatedOn: '2024-01-01T00:00:00.000Z',
          updatedBy: { id: 'user-1', name: 'User One' },
        })
        .mockResolvedValueOnce({
          id: oldSoftwareId,
          documentType: 'BANKRUPTCY_SOFTWARE',
          name: 'Old Software',
          status: 'active',
          updatedOn: '2024-01-01T00:00:00.000Z',
          updatedBy: { id: 'user-1', name: 'User One' },
        });

      const updatedTrustee = { ...trusteeWithOldSoftware, softwareId: newSoftwareId };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, { softwareId: newSoftwareId });

      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_SOFTWARE',
          before: 'Old Software',
          after: 'New Software',
        }),
      );
    });

    test('should rethrow non-404 errors from resolveSoftwareName for old software', async () => {
      const oldSoftwareId = 'sw-old';
      const newSoftwareId = 'sw-new';
      const trusteeWithOldSoftware = MockData.getTrustee({ softwareId: oldSoftwareId });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithOldSoftware);

      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById')
        .mockResolvedValueOnce({
          id: newSoftwareId,
          documentType: 'BANKRUPTCY_SOFTWARE',
          name: 'New Software',
          status: 'active',
          updatedOn: '2024-01-01T00:00:00.000Z',
          updatedBy: { id: 'user-1', name: 'User One' },
        })
        .mockRejectedValueOnce(
          new CamsError('BANKRUPTCY-SOFTWARE-MONGO-REPOSITORY', {
            status: 500,
            message: 'Connection timeout.',
          }),
        );

      const updatedTrustee = { ...trusteeWithOldSoftware, softwareId: newSoftwareId };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.updateTrustee(context, trusteeId, { softwareId: newSoftwareId }),
      );
      expect(actualError.isCamsError).toBe(true);
    });

    test('should throw BadRequestError when softwareId does not exist', async () => {
      const updateData = { softwareId: 'sw-nonexistent' };

      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockRejectedValue(
        new NotFoundError('BANKRUPTCY-SOFTWARE-MONGO-REPOSITORY', {
          message: 'No matching item found.',
        }),
      );

      await expect(trusteesUseCase.updateTrustee(context, trusteeId, updateData)).rejects.toThrow(
        BadRequestError,
      );
    });

    test('should let operational errors bubble up from validateSoftwareExists', async () => {
      const updateData = { softwareId: 'sw-123' };
      const operationalError = new CamsError('BANKRUPTCY-SOFTWARE-MONGO-REPOSITORY', {
        status: 500,
        message: 'Unable to retrieve bankruptcy software.',
      });

      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockRejectedValue(
        operationalError,
      );

      const thrownError = await getTheThrownError(() =>
        trusteesUseCase.updateTrustee(context, trusteeId, updateData),
      );
      expect(thrownError).not.toBeInstanceOf(BadRequestError);
      expect(thrownError.isCamsError).toBe(true);
    });

    test('should throw BadRequestError when banks are set without softwareId', async () => {
      const trusteeWithoutSoftware = MockData.getTrustee();
      delete trusteeWithoutSoftware.softwareId;
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithoutSoftware);

      const updateData = { banks: ['bank-1'] };

      await expect(trusteesUseCase.updateTrustee(context, trusteeId, updateData)).rejects.toThrow(
        BadRequestError,
      );
    });

    // bank-999 is not in sw-axos's associatedBanks, so loadAndValidateSoftware rejects it
    test('should throw BadRequestError when bank ID is not in software associatedBanks', async () => {
      const trusteeWithSoftware = MockData.getTrustee({ softwareId: 'sw-axos' });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithSoftware);
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: 'sw-axos',
        documentType: 'BANKRUPTCY_SOFTWARE',
        name: 'Axos',
        status: 'active',
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
        associatedBanks: [{ bankId: 'bank-1', bankName: 'Fifth Third', status: 'active' }],
      });

      const updateData = { banks: ['bank-999'] };

      await expect(trusteesUseCase.updateTrustee(context, trusteeId, updateData)).rejects.toThrow(
        BadRequestError,
      );
    });

    test('should allow banks that are in software associatedBanks', async () => {
      const trusteeWithSoftware = MockData.getTrustee({ softwareId: 'sw-axos' });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithSoftware);
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: 'sw-axos',
        documentType: 'BANKRUPTCY_SOFTWARE',
        name: 'Axos',
        status: 'active',
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
        associatedBanks: [
          { bankId: 'bank-1', bankName: 'Fifth Third', status: 'active' },
          { bankId: 'bank-2', bankName: 'Key Bank', status: 'active' },
        ],
      });

      const updateData = { banks: ['bank-1', 'bank-2'] };
      const updatedTrustee = { ...trusteeWithSoftware, banks: ['bank-1', 'bank-2'] };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, updateData);
      expect(result.banks).toEqual(['bank-1', 'bank-2']);
    });

    test('should resolve bank names in audit history when banks change', async () => {
      const trusteeWithSoftware = MockData.getTrustee({
        softwareId: 'sw-axos',
        banks: ['bank-1'],
      });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithSoftware);
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: 'sw-axos',
        documentType: 'BANKRUPTCY_SOFTWARE',
        name: 'Axos',
        status: 'active',
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
        associatedBanks: [
          { bankId: 'bank-1', bankName: 'Fifth Third', status: 'active' },
          { bankId: 'bank-2', bankName: 'Key Bank', status: 'active' },
        ],
      });

      const updateData = { banks: ['bank-1', 'bank-2'] };
      const updatedTrustee = { ...trusteeWithSoftware, banks: ['bank-1', 'bank-2'] };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_BANKS',
          trusteeId,
          before: ['Fifth Third'],
          after: ['Fifth Third', 'Key Bank'],
        }),
      );
    });

    test('should not create history when no fields change', async () => {
      const updateData = { name: existingTrustee.name };
      const updatedTrustee = { ...existingTrustee };

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(result).toEqual(updatedTrustee);
      expect(historyCreateSpy).not.toHaveBeenCalled();
    });

    test('should throw BadRequestError for invalid update data', async () => {
      const invalidUpdateData = { firstName: '' };

      await expect(
        trusteesUseCase.updateTrustee(context, trusteeId, invalidUpdateData),
      ).rejects.toThrow(BadRequestError);
    });

    test('should ignore immutable fields in update data', async () => {
      const updateData = {
        name: 'Updated Name',
        trusteeId: 'should-be-ignored',
        id: 'should-be-ignored',
        createdBy: userRef,
        createdOn: new Date().toISOString(),
        updatedBy: userRef,
        updatedOn: new Date().toISOString(),
      };
      const updatedTrustee = { ...existingTrustee, name: 'Updated Name' };

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(result).toEqual(updatedTrustee);
      expect(MockMongoRepository.prototype.updateTrustee).toHaveBeenCalledWith(
        trusteeId,
        expect.any(Object),
        userRef,
      );
    });

    test('should handle repository read error during update', async () => {
      const repositoryError = new Error('Trustee read failed');

      vi.spyOn(MockMongoRepository.prototype, 'read').mockRejectedValue(repositoryError);

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.updateTrustee(context, trusteeId, {}),
      );
      expect(actualError.isCamsError).toBe(true);
    });

    test('should handle repository update error', async () => {
      const repositoryError = new Error('Update failed');

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockRejectedValue(repositoryError);

      const actualError = await getTheThrownError(() =>
        trusteesUseCase.updateTrustee(context, trusteeId, {}),
      );
      expect(actualError.isCamsError).toBe(true);
    });

    test('should remove fields when patch values are null, undefined, or an object with all null/undefined properties', async () => {
      const updateData = {
        name: 'Updated Name',
        internal: {
          address: null,
          email: null,
          phone: null,
        },
        softwareId: null,
        banks: undefined,
      };
      const updatedTrustee = { ...existingTrustee, name: 'Updated Name' };
      delete updatedTrustee.internal;
      delete updatedTrustee.softwareId;
      delete updatedTrustee.banks;

      const mongoMock = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(mongoMock).toHaveBeenCalledWith(
        trusteeId,
        expect.objectContaining({ name: 'Updated Name' }),
        expect.any(Object),
      );
      const patchedArg = (mongoMock.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
      expect(patchedArg).not.toHaveProperty('internal');
      expect(patchedArg).not.toHaveProperty('softwareId');
      expect(patchedArg).not.toHaveProperty('banks');
      expect(result).toEqual(updatedTrustee);
      expect(result.softwareId).toBeUndefined();
      expect(result.banks).toBeUndefined();
    });

    test('should remove fields in nested objects when patch values are null, undefined, or an object with all null/undefined properties', async () => {
      const updateData = {
        name: 'Updated Name',
        internal: {
          address: {
            address1: '1234 Test Ln',
            address2: null,
            address3: null,
            city: 'Washington',
            state: 'DC',
            zipCode: '11111',
            countryCode: 'US' as const,
          },
          email: null,
          phone: {
            number: null,
            extension: null,
          },
        },
      };
      const updatedTrustee = {
        ...existingTrustee,
        name: 'Updated Name',
        internal: {
          address: {
            address1: '1234 Test Ln',
            city: 'Washington',
            state: 'DC',
            zipCode: '11111',
            countryCode: 'US',
          },
          email: undefined,
          phone: undefined,
        },
      };

      const mongoMock = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(mongoMock).toHaveBeenCalledWith(
        trusteeId,
        expect.objectContaining(updatedTrustee),
        expect.any(Object),
      );
      expect(result).toEqual(updatedTrustee);
      expect(result.softwareId).toBeUndefined();
      expect(result.banks).toBeUndefined();
    });

    test('should handle empty internal contact object when updating from empty to populated', async () => {
      const existingTrusteeWithEmptyInternal = {
        ...existingTrustee,
        internal: {},
      };
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(
        existingTrusteeWithEmptyInternal,
      );

      const newInternalContact = MockData.getContactInformation();
      const updateData = { internal: newInternalContact };
      const updatedTrustee = { ...existingTrusteeWithEmptyInternal, internal: newInternalContact };

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(result).toEqual(updatedTrustee);
      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_INTERNAL_CONTACT',
          trusteeId,
          before: undefined,
          after: newInternalContact,
        }),
      );
    });

    test('should handle empty internal contact object when updating from populated to empty', async () => {
      const existingInternalContact = MockData.getContactInformation();
      const existingTrusteeWithInternal = {
        ...existingTrustee,
        internal: existingInternalContact,
      };
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(
        existingTrusteeWithInternal,
      );

      const updateData = { internal: {} };
      const updatedTrustee = { ...existingTrusteeWithInternal, internal: {} };

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      const historyCreateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
        .mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, updateData);

      expect(result).toEqual(updatedTrustee);
      expect(historyCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_INTERNAL_CONTACT',
          trusteeId,
          before: existingInternalContact,
          after: undefined,
        }),
      );
    });

    test('should succeed when clearing both softwareId and banks', async () => {
      const softwareId = 'sw-axos';
      const baseSoftwareProfile = {
        id: softwareId,
        documentType: 'BANKRUPTCY_SOFTWARE' as const,
        name: 'Axos',
        status: 'active' as const,
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
      };
      const trusteeWithSoftwareAndBanks = MockData.getTrustee({
        softwareId,
        banks: ['bank-active'],
      });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(
        trusteeWithSoftwareAndBanks,
      );
      // resolveSoftwareName is called for the old softwareId during audit history recording
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        ...baseSoftwareProfile,
        associatedBanks: [],
      });
      const updatedTrustee = { ...trusteeWithSoftwareAndBanks };
      delete updatedTrustee.softwareId;
      delete updatedTrustee.banks;
      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, {
        softwareId: null,
        banks: null,
      });

      expect(updateTrusteeSpy).toHaveBeenCalled();
      expect(result.softwareId).toBeUndefined();
      expect(result.banks).toBeUndefined();
    });

    describe('bank status validation (CAMS-765)', () => {
      const softwareId = 'sw-axos';
      const baseSoftwareProfile = {
        id: softwareId,
        documentType: 'BANKRUPTCY_SOFTWARE' as const,
        name: 'Axos',
        status: 'active' as const,
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
      };
      const activeBanks = [
        { bankId: 'bank-active', bankName: 'Active Bank', status: 'active' as const },
        { bankId: 'bank-inactive', bankName: 'Inactive Bank', status: 'inactive' as const },
      ];

      let trusteeWithSoftware: ReturnType<typeof MockData.getTrustee>;

      beforeEach(() => {
        trusteeWithSoftware = MockData.getTrustee({ softwareId });
        vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithSoftware);
      });

      test('should throw BadRequestError and NOT call updateTrustee when bank status is inactive', async () => {
        vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
          ...baseSoftwareProfile,
          associatedBanks: activeBanks,
        });
        const updateTrusteeSpy = vi.spyOn(MockMongoRepository.prototype, 'updateTrustee');

        await expect(
          trusteesUseCase.updateTrustee(context, trusteeId, { banks: ['bank-inactive'] }),
        ).rejects.toThrow(BadRequestError);

        expect(updateTrusteeSpy).not.toHaveBeenCalled();
      });

      test('should throw BadRequestError when bank id is not in associatedBanks at all', async () => {
        vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
          ...baseSoftwareProfile,
          associatedBanks: [
            { bankId: 'bank-active', bankName: 'Active Bank', status: 'active' as const },
          ],
        });

        await expect(
          trusteesUseCase.updateTrustee(context, trusteeId, { banks: ['bank-unknown'] }),
        ).rejects.toThrow(BadRequestError);
      });

      test('should throw BadRequestError listing all invalid bank IDs when multiple are supplied', async () => {
        vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
          ...baseSoftwareProfile,
          associatedBanks: activeBanks,
        });

        const error = await trusteesUseCase
          .updateTrustee(context, trusteeId, {
            banks: ['bank-inactive', 'bank-unknown'],
          })
          .catch((e) => e);
        expect(error).toBeInstanceOf(BadRequestError);
        expect(error.message).toContain('bank-inactive');
        expect(error.message).toContain('bank-unknown');
      });

      test('should succeed and call updateTrustee when bank is active and associated', async () => {
        vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
          ...baseSoftwareProfile,
          associatedBanks: activeBanks,
        });
        const updatedTrustee = { ...trusteeWithSoftware, banks: ['bank-active'] };
        const updateTrusteeSpy = vi
          .spyOn(MockMongoRepository.prototype, 'updateTrustee')
          .mockResolvedValue(updatedTrustee);
        vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

        const result = await trusteesUseCase.updateTrustee(context, trusteeId, {
          banks: ['bank-active'],
        });

        expect(updateTrusteeSpy).toHaveBeenCalledWith(
          trusteeId,
          expect.objectContaining({ banks: ['bank-active'] }),
          expect.anything(),
        );
        expect(result.banks).toEqual(['bank-active']);
      });
    });

    describe('zoomInfoValidation', () => {
      test('should update trustee with valid zoomInfo', async () => {
        const updatedBy = getCamsUserReference(context.session.user);
        const newZoomInfo = {
          link: 'https://us02web.zoom.us/j/1234567890',
          phone: '123-456-7890',
          meetingId: '1234567890',
          passcode: '1234567890',
        };
        const updateData = { zoomInfo: newZoomInfo };
        const updatedTrustee = { ...existingTrustee, zoomInfo: newZoomInfo };

        const updateTrusteeSpy = vi
          .spyOn(MockMongoRepository.prototype, 'updateTrustee')
          .mockResolvedValue(updatedTrustee);
        const historyCreateSpy = vi
          .spyOn(MockMongoRepository.prototype, 'createTrusteeHistory')
          .mockResolvedValue();

        await trusteesUseCase.updateTrustee(context, trusteeId, updateData);
        expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, updatedBy);
        expect(historyCreateSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            documentType: 'AUDIT_ZOOM_INFO',
            trusteeId,
            after: newZoomInfo,
          }),
        );
      });

      test('should throw BadRequestError for zoomInfo with invalid phone format', async () => {
        const invalidZoomInfo = {
          link: 'https://us02web.zoom.us/j/1234567890',
          phone: '12345',
          meetingId: '1234567890',
          passcode: '1234567890',
        };
        const updateData = { zoomInfo: invalidZoomInfo };

        const error = await getTheThrownError(() =>
          trusteesUseCase.updateTrustee(context, trusteeId, updateData),
        );
        expect(error.isCamsError).toBe(true);
        expect(error.message).toContain(FIELD_VALIDATION_MESSAGES.PHONE_NUMBER);
      });

      test('should throw BadRequestError for zoomInfo with invalid link', async () => {
        const invalidZoomInfo = {
          link: 'not-a-valid-url',
          phone: '123-456-7890',
          meetingId: '1234567890',
          passcode: '1234567890',
        };
        const updateData = { zoomInfo: invalidZoomInfo };

        const error = await getTheThrownError(() =>
          trusteesUseCase.updateTrustee(context, trusteeId, updateData),
        );
        expect(error.isCamsError).toBe(true);
        expect(error.message).toContain(FIELD_VALIDATION_MESSAGES.ZOOM_LINK);
      });

      test.each([
        ['too short', '12345678'],
        ['too long', '123456789012'],
        ['non-numeric', 'INVALID'],
      ])(
        'should throw BadRequestError for zoomInfo with invalid meeting ID (%s)',
        async (_label, meetingId) => {
          const invalidZoomInfo = {
            link: 'https://us02web.zoom.us/j/1234567890',
            phone: '123-456-7890',
            meetingId,
            passcode: '1234567890',
          };
          const updateData = { zoomInfo: invalidZoomInfo };

          const error = await getTheThrownError(() =>
            trusteesUseCase.updateTrustee(context, trusteeId, updateData),
          );
          expect(error.isCamsError).toBe(true);
          expect(error.message).toContain(FIELD_VALIDATION_MESSAGES.ZOOM_MEETING_ID);
        },
      );

      test.each([
        ['too short', '123456789'],
        ['too long', '12345678901'],
        ['non-numeric', 'ABCDEFGHIJ'],
      ])(
        'should throw BadRequestError for zoomInfo with invalid passcode (%s)',
        async (_label, passcode) => {
          const invalidZoomInfo = {
            link: 'https://us02web.zoom.us/j/1234567890',
            phone: '123-456-7890',
            meetingId: '1234567890',
            passcode,
          };
          const updateData = { zoomInfo: invalidZoomInfo };

          const error = await getTheThrownError(() =>
            trusteesUseCase.updateTrustee(context, trusteeId, updateData),
          );
          expect(error.isCamsError).toBe(true);
          expect(error.message).toContain(FIELD_VALIDATION_MESSAGES.ZOOM_PASSCODE);
        },
      );

      test('should throw BadRequestError for zoomInfo with link exceeding max length', async () => {
        const invalidZoomInfo = {
          link: 'https://us02web.zoom.us/j/' + 'a'.repeat(300),
          phone: '123-456-7890',
          meetingId: '1234567890',
          passcode: '1234567890',
        };
        const updateData = { zoomInfo: invalidZoomInfo };

        const error = await getTheThrownError(() =>
          trusteesUseCase.updateTrustee(context, trusteeId, updateData),
        );
        expect(error.isCamsError).toBe(true);
        expect(error.message).toContain(FIELD_VALIDATION_MESSAGES.ZOOM_LINK_MAX_LENGTH);
      });

      test('should throw BadRequestError for zoomInfo with empty required fields', async () => {
        const invalidZoomInfo = {
          link: '',
          phone: '123-456-7890',
          meetingId: '1234567890',
          passcode: '1234567890',
        };
        const updateData = { zoomInfo: invalidZoomInfo };

        await expect(trusteesUseCase.updateTrustee(context, trusteeId, updateData)).rejects.toThrow(
          BadRequestError,
        );
      });
    });

    test('should use the provided actingUser instead of context.session.user when given', async () => {
      const systemUser = { id: 'SYSTEM', name: 'Zoom Info Import' };
      const zoomInfo = {
        link: 'https://us02web.zoom.us/j/1234567890',
        phone: '123-456-7890',
        meetingId: '1234567890',
        passcode: '1234567890',
      };
      const updateData = { zoomInfo };
      const updatedTrustee = { ...existingTrustee, zoomInfo };

      const updateTrusteeSpy = vi
        .spyOn(MockMongoRepository.prototype, 'updateTrustee')
        .mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      await trusteesUseCase.updateTrustee(context, trusteeId, updateData, systemUser);

      expect(updateTrusteeSpy).toHaveBeenCalledWith(trusteeId, updatedTrustee, systemUser);
    });

    test('should not require context.session when actingUser is provided', async () => {
      const systemUser = { id: 'SYSTEM', name: 'Zoom Info Import' };
      const zoomInfo = {
        link: 'https://us02web.zoom.us/j/1234567890',
        phone: '123-456-7890',
        meetingId: '1234567890',
        passcode: '1234567890',
      };
      const updateData = { zoomInfo };
      const updatedTrustee = { ...existingTrustee, zoomInfo };
      const contextWithoutSession = { ...context, session: undefined };

      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      await expect(
        trusteesUseCase.updateTrustee(contextWithoutSession, trusteeId, updateData, systemUser),
      ).resolves.toEqual(updatedTrustee);
    });
  });

  describe('change set emission', () => {
    let updateTrusteeSpy: ReturnType<typeof vi.spyOn>;
    let queueTrusteeChangeNotificationSpy: Mock<
      (event: TrusteeChangeNotificationEvent) => Promise<void>
    >;

    beforeEach(async () => {
      vi.restoreAllMocks();
      context = await createMockApplicationContext();

      queueTrusteeChangeNotificationSpy = vi.fn().mockResolvedValue(undefined);
      vi.spyOn(factory, 'getApiToDataflowsGateway').mockReturnValue({
        queueTrusteeChangeNotification: queueTrusteeChangeNotificationSpy,
        queueTrusteeDataReportStart: vi.fn(),
        queueCaseAssignmentEvent: vi.fn(),
        queueCaseReload: vi.fn(),
        queueTrusteeVerificationRemap: vi.fn(),
      });

      trusteesUseCase = new TrusteesUseCase(context);

      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([]);
      updateTrusteeSpy = vi.spyOn(MockMongoRepository.prototype, 'updateTrustee');
    });

    // Reads the enqueued changeSet through the public notification contract rather than reaching
    // into the private recordAuditHistory method, so these tests survive refactors of that method.
    async function captureChangeSet(
      before: ReturnType<typeof MockData.getTrustee>,
      after: ReturnType<typeof MockData.getTrustee>,
      diff: Parameters<TrusteesUseCase['updateTrustee']>[2],
    ) {
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(before);
      updateTrusteeSpy.mockResolvedValue(after);
      // The per-save email carries Zoom changes only while the daily digest is off (CAMS-989).
      context.featureFlags['daily-zoom-change-email'] = false;

      await trusteesUseCase.updateTrustee(context, before.trusteeId, diff);

      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      return changeSet;
    }

    test('emits a single Name field for a name-only change', async () => {
      const before = MockData.getTrustee({ name: 'Henry Green' });
      const after = { ...before, name: 'Henry G. Green' };

      const changeSet = await captureChangeSet(before, after, { name: 'Henry G. Green' });

      expect(changeSet.trusteeId).toBe(before.trusteeId);
      expect(changeSet.trusteeName).toBe(after.name);
      expect(changeSet.fields).toHaveLength(1);
      expect(changeSet.fields[0]).toMatchObject({
        label: 'Name',
        comparisons: [{ before: 'Henry Green', after: 'Henry G. Green' }],
        category: 'profile',
        section: 'appointment',
      });
    });

    test('emits multiple fields for a multi-field profile change', async () => {
      const before = MockData.getTrustee();
      const newPublic = MockData.getPublicContact();
      const after = { ...before, name: 'Renamed', public: newPublic };

      const changeSet = await captureChangeSet(before, after, {
        name: 'Renamed',
        public: newPublic,
      });

      const labels = changeSet.fields.map((f) => f.label);
      expect(labels).toContain('Name');
      expect(labels).toContain('Public Contact');
    });

    test('zoom info changes emit one meeting-section field per changed sub-property', async () => {
      const before = MockData.getTrustee({
        zoomInfo: {
          link: 'https://zoom.us/j/1234567890',
          phone: '555-555-0000',
          meetingId: '123456789',
          passcode: '1111111111',
        },
      });
      const newZoom = {
        link: 'https://zoom.us/j/9876543210',
        phone: '555-555-1111',
        meetingId: '987654321',
        passcode: '2222222222',
      };
      const after = { ...before, zoomInfo: newZoom };

      const changeSet = await captureChangeSet(before, after, { zoomInfo: newZoom });

      const zoomField = changeSet.fields.find((f) => f.label === 'Zoom Info');
      expect(zoomField).toBeDefined();
      expect(zoomField?.category).toBe('zoom-341');
      expect(zoomField?.section).toBe('meeting');
      expect(zoomField?.comparisons).toHaveLength(4);

      const linkComparison = zoomField?.comparisons.find((c) => c.propertyName === 'Link');
      expect(linkComparison?.before).toBe('https://zoom.us/j/1234567890');
      expect(linkComparison?.after).toBe('https://zoom.us/j/9876543210');
    });

    test('zoom info field includes accountEmail when present', async () => {
      const before = MockData.getTrustee({
        zoomInfo: {
          link: 'https://zoom.us/j/1234567890',
          phone: '555-555-0000',
          meetingId: '123456789',
          passcode: '1111111111',
          accountEmail: 'old@zoom.test',
        },
      });
      const newZoom = {
        link: 'https://zoom.us/j/9876543210',
        phone: '555-555-1111',
        meetingId: '987654321',
        passcode: '2222222222',
        accountEmail: 'new@zoom.test',
      };
      const after = { ...before, zoomInfo: newZoom };

      const changeSet = await captureChangeSet(before, after, { zoomInfo: newZoom });

      const zoomField = changeSet.fields.find((f) => f.label === 'Zoom Info');
      const accountEmailComparison = zoomField?.comparisons.find(
        (c) => c.propertyName === 'Account Email',
      );
      expect(accountEmailComparison?.before).toBe('old@zoom.test');
      expect(accountEmailComparison?.after).toBe('new@zoom.test');
    });

    test('zoom info emits only fields that changed when before has only a link', async () => {
      const before = MockData.getTrustee({
        zoomInfo: {
          link: 'https://zoom.us/j/1234567890',
          phone: '',
          meetingId: '',
          passcode: '',
        },
      });
      const newZoom = {
        link: 'https://zoom.us/j/9876543210',
        phone: '555-555-1111',
        meetingId: '987654321',
        passcode: '2222222222',
      };
      const after = { ...before, zoomInfo: newZoom };

      const changeSet = await captureChangeSet(before, after, { zoomInfo: newZoom });

      const zoomField = changeSet.fields.find((f) => f.label === 'Zoom Info');
      const propertyNames = zoomField?.comparisons.map((c) => c.propertyName);
      expect(propertyNames).toContain('Link');
      expect(propertyNames).toContain('Phone');
      expect(propertyNames).toContain('Meeting ID');
      expect(propertyNames).toContain('Passcode');
    });

    test('zoom info emits only fields that changed when before has no link', async () => {
      const before = MockData.getTrustee({
        zoomInfo: {
          link: '',
          phone: '555-555-0000',
          meetingId: '123456789',
          passcode: '1111111111',
        },
      });
      const newZoom = {
        link: 'https://zoom.us/j/9876543210',
        phone: '555-555-1111',
        meetingId: '987654321',
        passcode: '2222222222',
      };
      const after = { ...before, zoomInfo: newZoom };

      const changeSet = await captureChangeSet(before, after, { zoomInfo: newZoom });

      const zoomField = changeSet.fields.find((f) => f.label === 'Zoom Info');
      const propertyNames = zoomField?.comparisons.map((c) => c.propertyName);
      expect(propertyNames).toContain('Link');
      expect(propertyNames).toContain('Phone');
      expect(propertyNames).not.toContain('Account Email');
    });

    test.each([
      ['an untyped phone', { phone: { number: '555-111-0000' } }],
      ['an Office number', { phones: [{ number: '555-111-0000', type: 'office' }] }],
    ])(
      'changing the number of a trustee stored with %s emits a Phone field',
      async (_d, stored) => {
        context.featureFlags['trustee-public-office-fax'] = false;
        const { phones: _phones, ...contact } = MockData.getPublicContact();
        const before = MockData.getTrustee({
          public: { ...contact, ...stored } as PublicContactInformation,
        });
        const newPublic: PublicContactInformation = {
          ...contact,
          phones: [{ number: '555-111-0001', extension: '7', type: 'office' }],
        };

        const changeSet = await captureChangeSet(
          before,
          { ...before, public: newPublic },
          { public: newPublic },
        );

        expect(changeSet.fields).toEqual([
          expect.objectContaining({
            label: 'Public Contact',
            comparisons: [
              { propertyName: 'Phone', before: '555-111-0000', after: '555-111-0001 x7' },
            ],
          }),
        ]);
      },
    );

    describe('public Office and Fax numbers', () => {
      const office: TypedPhoneNumber = { number: '202-555-0100', type: 'office' };
      const newOffice: TypedPhoneNumber = { number: '202-555-0199', type: 'office' };
      const fax: TypedPhoneNumber = { number: '202-555-0101', extension: '3', type: 'fax' };
      const newFax: TypedPhoneNumber = { number: '202-555-0102', type: 'fax' };

      function changePhones(before: TypedPhoneNumber[], after: TypedPhoneNumber[]) {
        const trustee = MockData.getTrustee({
          public: MockData.getPublicContact({ phones: before }),
        });
        const newPublic = { ...trustee.public, phones: after };
        return captureChangeSet(trustee, { ...trustee, public: newPublic }, { public: newPublic });
      }

      const officeChange = {
        propertyName: 'Office Phone',
        before: '202-555-0100',
        after: '202-555-0199',
      };

      test.each([
        [
          'a Fax number is added',
          [office],
          [office, fax],
          [{ propertyName: 'Fax', before: '', after: '202-555-0101 x3' }],
        ],
        [
          'a Fax number is changed',
          [office, fax],
          [office, newFax],
          [{ propertyName: 'Fax', before: '202-555-0101 x3', after: '202-555-0102' }],
        ],
        [
          'a Fax number is removed',
          [office, fax],
          [office],
          [{ propertyName: 'Fax', before: '202-555-0101 x3', after: '' }],
        ],
        ['only the Office number is changed', [office, fax], [newOffice, fax], [officeChange]],
        [
          'both are changed in one save',
          [office, fax],
          [newOffice, newFax],
          [officeChange, { propertyName: 'Fax', before: '202-555-0101 x3', after: '202-555-0102' }],
        ],
      ])('sends one labeled email line per number when %s', async (_d, before, after, lines) => {
        context.featureFlags['trustee-public-office-fax'] = true;

        const changeSet = await changePhones(before, after);

        expect(changeSet.fields).toEqual([
          expect.objectContaining({ label: 'Public Contact', comparisons: lines }),
        ]);
        expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledTimes(1);
      });

      test('sends no email for a Fax-only change when the flag is off', async () => {
        context.featureFlags['trustee-public-office-fax'] = false;
        const trustee = MockData.getTrustee({
          public: MockData.getPublicContact({ phones: [office, fax] }),
        });
        const newPublic = { ...trustee.public, phones: [office, newFax] };
        vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trustee);
        updateTrusteeSpy.mockResolvedValue({ ...trustee, public: newPublic });

        await trusteesUseCase.updateTrustee(context, trustee.trusteeId, { public: newPublic });

        expect(updateTrusteeSpy).toHaveBeenCalledTimes(1);
        expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
      });

      test('labels the Office number Phone and leaves out Fax when the flag is off', async () => {
        context.featureFlags['trustee-public-office-fax'] = false;

        const changeSet = await changePhones([office, fax], [newOffice, newFax]);

        expect(changeSet.fields).toEqual([
          expect.objectContaining({
            comparisons: [{ ...officeChange, propertyName: 'Phone' }],
          }),
        ]);
      });
    });

    test('changing only the extension of the Office number is recorded in the history', async () => {
      context.featureFlags['trustee-public-office-fax'] = false;
      const contact = MockData.getPublicContact();
      const withExtension = (extension: string): PublicContactInformation => ({
        ...contact,
        phones: [{ number: '555-111-0000', extension, type: 'office' }],
      });
      const before = MockData.getTrustee({ public: withExtension('12') });
      const after = { ...before, public: withExtension('13') };
      const historySpy = vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory');

      const changeSet = await captureChangeSet(before, after, { public: after.public });

      expect(historySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_PUBLIC_CONTACT',
          before: before.public,
          after: after.public,
        }),
      );
      expect(changeSet.fields).toEqual([
        expect.objectContaining({
          label: 'Public Contact',
          comparisons: [
            { propertyName: 'Phone', before: '555-111-0000 x12', after: '555-111-0000 x13' },
          ],
        }),
      ]);
    });

    test('public contact change emits no Address field when before has no address', async () => {
      const publicWithoutAddress = {
        phone: { number: '555-111-0000' },
        email: 'old@example.test',
      } as unknown as PublicContactInformation;
      const newPublic = MockData.getPublicContact();
      const before = MockData.getTrustee({ public: publicWithoutAddress });
      const after = { ...before, public: newPublic };

      const changeSet = await captureChangeSet(before, after, { public: newPublic });

      const publicContactField = changeSet.fields.find((f) => f.label === 'Public Contact');
      const addressComparison = publicContactField?.comparisons.find(
        (c) => c.propertyName === 'Address',
      );
      expect(addressComparison?.before ?? '').toBe('');
    });

    test('software removal writes audit history but does not enqueue a notification', async () => {
      const oldSoftwareId = 'sw-old';
      const trusteeWithSoftware = MockData.getTrustee({ softwareId: oldSoftwareId });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithSoftware);

      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: oldSoftwareId,
        documentType: 'BANKRUPTCY_SOFTWARE',
        name: 'Old Software',
        status: 'active',
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
      });

      const updatedTrustee = { ...trusteeWithSoftware, softwareId: undefined };
      updateTrusteeSpy.mockResolvedValue(updatedTrustee);
      const historySpy = vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory');

      await trusteesUseCase.updateTrustee(context, trusteeWithSoftware.trusteeId, {
        softwareId: null,
      });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
      expect(historySpy).toHaveBeenCalledWith(
        expect.objectContaining({ documentType: 'AUDIT_SOFTWARE' }),
      );
    });

    test('removing all banks writes audit history but does not enqueue a notification', async () => {
      const before = MockData.getTrustee({ softwareId: 'sw-1', banks: ['bank-old'] });
      const after = { ...before, banks: undefined };
      const historySpy = vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory');

      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(before);
      updateTrusteeSpy.mockResolvedValue(after);

      await trusteesUseCase.updateTrustee(context, before.trusteeId, { banks: null });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
      expect(historySpy).toHaveBeenCalledWith(
        expect.objectContaining({ documentType: 'AUDIT_BANKS' }),
      );
    });

    test('banks change writes audit history with resolved names but does not enqueue a notification', async () => {
      const before = MockData.getTrustee({ softwareId: 'sw-1', banks: ['bank-old'] });
      const after = { ...before, banks: ['bank-new'] };
      const historySpy = vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory');

      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: 'sw-1',
        documentType: 'BANKRUPTCY_SOFTWARE',
        name: 'TestSoft',
        status: 'active',
        updatedOn: '2024-01-01T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'User One' },
        associatedBanks: [
          { bankId: 'bank-old', bankName: 'Old Bank', status: 'active' },
          { bankId: 'bank-new', bankName: 'New Bank', status: 'active' },
        ],
      });

      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(before);
      updateTrusteeSpy.mockResolvedValue(after);

      await trusteesUseCase.updateTrustee(context, before.trusteeId, { banks: ['bank-new'] });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
      expect(historySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentType: 'AUDIT_BANKS',
          before: ['Old Bank'],
          after: ['New Bank'],
        }),
      );
    });

    test('contact address with empty sub-fields emits an Address field with empty before value', async () => {
      const publicWithEmptyAddress = {
        phone: { number: '555-111-0000' },
        email: 'old@example.test',
        address: { address1: '', city: '', state: '', zipCode: '', countryCode: '' },
      } as unknown as PublicContactInformation;
      const newPublic = MockData.getPublicContact();
      const before = MockData.getTrustee({ public: publicWithEmptyAddress });
      const after = { ...before, public: newPublic };

      const changeSet = await captureChangeSet(before, after, { public: newPublic });

      const publicContactField2 = changeSet.fields.find((f) => f.label === 'Public Contact');
      const addressField = publicContactField2?.comparisons.find(
        (c) => c.propertyName === 'Address',
      );
      expect(addressField?.before ?? '').toBe('');
    });
  });

  describe('updateTrustee notification dispatch', () => {
    const trusteeId = 'trustee-notify-1';
    let existingTrustee: ReturnType<typeof MockData.getTrustee>;
    let queueTrusteeChangeNotificationSpy: Mock<
      (event: TrusteeChangeNotificationEvent) => Promise<void>
    >;

    afterEach(() => {
      // Plain process.env mutation, not vi.stubEnv: createMockApplicationContext()
      // reassigns process.env wholesale (testing-utilities.ts), which defeats
      // vi.stubEnv/vi.unstubAllEnvs's internal bookkeeping. Runs unconditionally
      // (even if a test's assertions throw) so CAMS_FRONTEND_URL never leaks into
      // later tests in this file.
      delete process.env.CAMS_FRONTEND_URL;
    });

    beforeEach(async () => {
      vi.restoreAllMocks();
      context = await createMockApplicationContext();

      queueTrusteeChangeNotificationSpy = vi.fn().mockResolvedValue(undefined);
      vi.spyOn(factory, 'getApiToDataflowsGateway').mockReturnValue({
        queueTrusteeChangeNotification: queueTrusteeChangeNotificationSpy,
        queueTrusteeDataReportStart: vi.fn(),
        queueCaseAssignmentEvent: vi.fn(),
        queueCaseReload: vi.fn(),
        queueTrusteeVerificationRemap: vi.fn(),
      });

      trusteesUseCase = new TrusteesUseCase(context);

      existingTrustee = MockData.getTrustee({ trusteeId, name: 'Henry Green' });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(existingTrustee);
      vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory').mockResolvedValue();

      // Provide a CH7 active appointment so resolveChapters resolves.
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        MockData.getTrusteeAppointment({
          trusteeId,
          chapter: '7',
          status: 'active',
          appointedDate: '2020-01-15',
        }),
      ]);
    });

    test('enqueues the fully-enriched changeSet (chapters, author, changedAt) on a profile-only change', async () => {
      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledWith({
        changeSet: expect.objectContaining({
          trusteeId,
          chapters: ['7'],
          author: { name: context.session.user.name, email: context.session.user.email },
          changedAt: expect.any(String),
        }),
      });
    });

    test('enqueued changeSet omits chapters when the trustee has no appointments', async () => {
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([]);

      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      expect(changeSet.chapters).toBeUndefined();
    });

    test('enqueued changeSet includes every distinct chapter regardless of appointment status', async () => {
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        MockData.getTrusteeAppointment({
          trusteeId,
          chapter: '13',
          status: 'inactive',
          appointedDate: '2024-01-01',
        }),
        MockData.getTrusteeAppointment({
          trusteeId,
          chapter: '7',
          status: 'active',
          appointedDate: '2020-01-15',
        }),
      ]);

      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      expect(changeSet.chapters).toEqual(['13', '7']);
    });

    test('enqueued changeSet dedupes appointments that share a chapter', async () => {
      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockResolvedValue([
        MockData.getTrusteeAppointment({
          trusteeId,
          chapter: '7',
          status: 'active',
          appointedDate: '2020-01-15',
        }),
        MockData.getTrusteeAppointment({
          trusteeId,
          chapter: '7',
          status: 'inactive',
          appointedDate: '2018-01-15',
        }),
        MockData.getTrusteeAppointment({
          trusteeId,
          chapter: '11',
          status: 'active',
          appointedDate: '2024-06-01',
        }),
      ]);

      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      expect(changeSet.chapters).toEqual(['7', '11']);
    });

    test('does not enqueue when the change set is empty', async () => {
      // Update with the existing name -> no fields differ.
      const updatedTrustee = { ...existingTrustee };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: existingTrustee.name });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
    });

    test('returns the updated trustee successfully when the enqueue call rejects', async () => {
      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      // An enqueue failure must never fail the save -- this preserves today's contract that a
      // notification-side failure of any kind never blocks the save.
      queueTrusteeChangeNotificationSpy.mockRejectedValue(new Error('queue unavailable'));
      const errorSpy = vi.spyOn(context.logger, 'error');

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, {
        name: 'Henry G. Green',
      });

      expect(result).toEqual(updatedTrustee);
      expect(errorSpy).toHaveBeenCalledWith(
        'TRUSTEES-USE-CASE',
        '[notification-send-failure] Failed to prepare or enqueue trustee change notification.',
        expect.any(Error),
      );
    });

    test('returns the updated trustee successfully when resolveChapters throws, and never enqueues', async () => {
      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      vi.spyOn(MockMongoRepository.prototype, 'getAppointmentsByTrusteeIds').mockRejectedValue(
        new Error('Simulated repository failure'),
      );
      const errorSpy = vi.spyOn(context.logger, 'error');

      const result = await trusteesUseCase.updateTrustee(context, trusteeId, {
        name: 'Henry G. Green',
      });

      expect(result).toEqual(updatedTrustee);
      expect(errorSpy).toHaveBeenCalledWith(
        'TRUSTEES-USE-CASE',
        '[notification-send-failure] Failed to prepare or enqueue trustee change notification.',
        expect.any(Error),
      );
      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
    });

    test('multi-field save enqueues one changeSet whose fields contain every changed label', async () => {
      const newPublic = MockData.getPublicContact({ companyName: 'New Co' });
      const updatedTrustee = {
        ...existingTrustee,
        name: 'Henry G. Green',
        public: newPublic,
      };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, {
        name: 'Henry G. Green',
        public: newPublic,
      });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledTimes(1);
      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      expect(changeSet.fields.map((field: { label: string }) => field.label)).toEqual(
        expect.arrayContaining(['Name', 'Public Contact']),
      );
    });

    test('enqueued changeSet author reflects the session user name and email', async () => {
      context.session.user = {
        ...context.session.user,
        name: 'Alex Rivera',
        email: 'alex@ustp.test',
      };

      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledWith({
        changeSet: expect.objectContaining({
          author: { name: 'Alex Rivera', email: 'alex@ustp.test' },
        }),
      });
    });

    test('enqueued changeSet includes a profileLink when CAMS_FRONTEND_URL is set', async () => {
      process.env.CAMS_FRONTEND_URL = 'https://cams.ustp.gov';

      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledWith({
        changeSet: expect.objectContaining({
          profileLink: `https://cams.ustp.gov/trustees/${trusteeId}`,
        }),
      });
    });

    test('enqueued changeSet includes a profileLink when CAMS_FRONTEND_URL has a trailing slash', async () => {
      process.env.CAMS_FRONTEND_URL = 'https://cams.ustp.gov/';

      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledWith({
        changeSet: expect.objectContaining({
          profileLink: `https://cams.ustp.gov/trustees/${trusteeId}`,
        }),
      });
    });

    test('enqueued changeSet omits profileLink when CAMS_FRONTEND_URL fails the https?:// check', async () => {
      process.env.CAMS_FRONTEND_URL = 'not-a-url';

      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledTimes(1);
      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      expect(changeSet.profileLink).toBeUndefined();
    });

    test('enqueued changeSet omits profileLink when CAMS_FRONTEND_URL is not set', async () => {
      const updatedTrustee = { ...existingTrustee, name: 'Henry G. Green' };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { name: 'Henry G. Green' });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledTimes(1);
      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      expect(changeSet.profileLink).toBeUndefined();
    });

    test('does not enqueue when only internal contact changes', async () => {
      const newInternal = MockData.getContactInformation({ companyName: 'Internal Co' });
      const updatedTrustee = { ...existingTrustee, internal: newInternal };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { internal: newInternal });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
    });

    test('does not enqueue when only banks change', async () => {
      const trusteeWithSoftware = MockData.getTrustee({ trusteeId, softwareId: 'sw-axos' });
      vi.spyOn(MockMongoRepository.prototype, 'read').mockResolvedValue(trusteeWithSoftware);
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: 'sw-axos',
        name: 'Axos',
        associatedBanks: [
          { bankId: 'bank-a', bankName: 'Bank A', status: 'active' },
          { bankId: 'bank-b', bankName: 'Bank B', status: 'active' },
        ],
      } as BankruptcySoftwareProfile);
      const updatedTrustee = { ...trusteeWithSoftware, banks: ['bank-a'] };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { banks: ['bank-a'] });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
    });

    test('does not enqueue when only software vendor changes', async () => {
      const newSoftwareId = 'sw-new';
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: newSoftwareId,
        name: 'New Vendor',
        associatedBanks: [],
      } as BankruptcySoftwareProfile);
      const updatedTrustee = { ...existingTrustee, softwareId: newSoftwareId };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, { softwareId: newSoftwareId });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
    });

    test('does not enqueue when only suppressed fields change', async () => {
      const newInternal = MockData.getContactInformation({ companyName: 'Internal Co' });
      const newSoftwareId = 'sw-new';
      vi.spyOn(MockMongoRepository.prototype, 'findSoftwareById').mockResolvedValue({
        id: newSoftwareId,
        name: 'New Vendor',
        associatedBanks: [],
      } as BankruptcySoftwareProfile);
      const updatedTrustee = {
        ...existingTrustee,
        internal: newInternal,
        softwareId: newSoftwareId,
      };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, {
        internal: newInternal,
        softwareId: newSoftwareId,
      });

      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
    });

    test('enqueues when name and internal contact change together, omitting internal contact from the changeSet fields', async () => {
      const newInternal = MockData.getContactInformation({ companyName: 'Internal Co' });
      const updatedTrustee = {
        ...existingTrustee,
        name: 'Henry G. Green',
        internal: newInternal,
      };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);

      await trusteesUseCase.updateTrustee(context, trusteeId, {
        name: 'Henry G. Green',
        internal: newInternal,
      });

      expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledTimes(1);
      const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
      expect(changeSet.fields.map((field: { label: string }) => field.label)).toEqual(['Name']);
    });

    test('still writes audit history for suppressed fields even when notification is not sent', async () => {
      const newInternal = MockData.getContactInformation({ companyName: 'Internal Co' });
      const updatedTrustee = { ...existingTrustee, internal: newInternal };
      vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
      const historySpy = vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory');

      await trusteesUseCase.updateTrustee(context, trusteeId, { internal: newInternal });

      expect(historySpy).toHaveBeenCalledWith(
        expect.objectContaining({ documentType: 'AUDIT_INTERNAL_CONTACT' }),
      );
      expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
    });

    describe('daily-zoom-change-email flag (CAMS-989)', () => {
      const newZoom = {
        link: 'https://zoom.us/j/9876543210',
        phone: '555-555-1111',
        meetingId: '987654321',
        passcode: '2222222222',
      };

      function saveZoomChange(diff: Parameters<TrusteesUseCase['updateTrustee']>[2]) {
        const updatedTrustee = { ...existingTrustee, ...diff };
        vi.spyOn(MockMongoRepository.prototype, 'updateTrustee').mockResolvedValue(updatedTrustee);
        return trusteesUseCase.updateTrustee(context, trusteeId, diff);
      }

      test('queues the Zoom email when the flag is off', async () => {
        context.featureFlags['daily-zoom-change-email'] = false;

        await saveZoomChange({ zoomInfo: newZoom });

        const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
        expect(changeSet.fields.map((field) => field.category)).toEqual(['zoom-341']);
      });

      test('queues the Zoom email when the flag is absent', async () => {
        delete context.featureFlags['daily-zoom-change-email'];

        await saveZoomChange({ zoomInfo: newZoom });

        const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
        expect(changeSet.fields.map((field) => field.category)).toEqual(['zoom-341']);
      });

      test('queues no email for a Zoom-only save when the flag is on, but still writes Zoom history', async () => {
        context.featureFlags['daily-zoom-change-email'] = true;
        const historySpy = vi.spyOn(MockMongoRepository.prototype, 'createTrusteeHistory');

        await saveZoomChange({ zoomInfo: newZoom });

        expect(queueTrusteeChangeNotificationSpy).not.toHaveBeenCalled();
        expect(historySpy).toHaveBeenCalledWith(
          expect.objectContaining({ documentType: 'AUDIT_ZOOM_INFO' }),
        );
      });

      test('queues only the profile fields when the flag is on and a save changes Zoom and profile', async () => {
        context.featureFlags['daily-zoom-change-email'] = true;

        await saveZoomChange({ name: 'Henry G. Green', zoomInfo: newZoom });

        expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledTimes(1);
        const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
        expect(changeSet.fields.map((field) => field.label)).toEqual(['Name']);
      });

      // CAMS-990: the daily digest also reports public contact changes, but the per-save
      // profile email to the chapter oversight lists still goes out.
      test('queues the public contact profile email when the flag is on', async () => {
        context.featureFlags['daily-zoom-change-email'] = true;

        await saveZoomChange({ public: MockData.getContactInformation() });

        expect(queueTrusteeChangeNotificationSpy).toHaveBeenCalledTimes(1);
        const { changeSet } = queueTrusteeChangeNotificationSpy.mock.calls[0][0];
        expect(changeSet.fields).toEqual([
          expect.objectContaining({ label: 'Public Contact', category: 'profile' }),
        ]);
      });
    });
  });
});
