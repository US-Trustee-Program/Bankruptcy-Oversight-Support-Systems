import { vi, Mock } from 'vitest';
import { ApplicationContext } from '../../adapters/types/basic';
import { CaseAssignmentUseCase } from './case-assignment';
import { CaseAssignment } from '@common/cams/assignments';
import {
  createMockApplicationContext,
  createMockApplicationContextSession,
} from '../../testing/testing-utilities';
import MockData from '@common/cams/test-utilities/mock-data';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import CaseManagement from '../cases/case-management';
import { getCourtDivisionCodes } from '@common/cams/users';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { ConsolidationOrder } from '@common/cams/orders';
import factory from '../../factory';
import { OfficeStaff } from '../../adapters/gateways/mongo/offices.mongo.repository';
import { ACMS_SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import { MANHATTAN } from '@common/cams/test-utilities/courts.mock';
import { OfficeUserRolesPredicate } from '@common/api/search';
import { delay } from '@common/delay';
import { OfficesRepository } from '../../use-cases/gateways.types';
import { NO_REGION, UserRoleAssignment } from '@common/cams/user-access';

const randomId = () => {
  return '' + Math.random() * 99999999;
};

describe('Case assignment tests', () => {
  let applicationContext: ApplicationContext;
  const userOffice = MockData.randomUstpOffice();
  const user = {
    id: 'userId-Mock Name',
    name: 'Mock Name',
    offices: [userOffice],
    roles: [CamsRole.CaseAssignmentManager],
  };

  describe('findAssignmentsByCaseId', () => {
    beforeEach(async () => {
      applicationContext = await createMockApplicationContext({
        env: {
          STARTING_MONTH: '-6',
        },
      });
      applicationContext.session = await createMockApplicationContextSession({ user });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test('should return all assignments for a given case ID', async () => {
      const caseId = '111-22-12345';
      const assignments = [
        {
          caseId: caseId,
          name: 'Joe',
          role: CamsRole.TrialAttorney,
          assignedOn: new Date().toISOString(),
        },
        {
          caseId: caseId,
          name: 'Jane',
          role: CamsRole.TrialAttorney,
          assignedOn: new Date().toISOString(),
        },
      ];
      const expectedMap = new Map([[caseId, assignments]]);
      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        expectedMap,
      );

      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);

      const actualAssignments = await assignmentUseCase.findAssignmentsByCaseId([caseId]);

      expect(actualAssignments.get(caseId).length).toEqual(2);
      expect(actualAssignments).toEqual(expectedMap);
    });
  });

  describe('createTrialAttorneyAssignments', () => {
    const attorneyJaneSmith = { id: 'userId-Jane Smith', name: 'Jane Smith' };
    const officeStaffJaneSmith: OfficeStaff = {
      ...attorneyJaneSmith,
      updatedBy: ACMS_SYSTEM_USER_REFERENCE,
      updatedOn: MockData.getDateBeforeToday().toISOString(),
      officeCode: MANHATTAN.officeCode,
      roles: [CamsRole.TrialAttorney],
      documentType: 'OFFICE_STAFF',
      ttl: 100,
    };
    const attorneyJoeNobel = { id: 'userId-Joe Nobel', name: 'Joe Nobel' };
    const officeStaffJoeNobel = {
      ...officeStaffJaneSmith,
      ...attorneyJoeNobel,
    };
    const caseId = '081-23-01176';
    const role = CamsRole.TrialAttorney;

    let assignmentEventSpy: Mock<(event: CaseAssignment) => Promise<void>>;

    beforeEach(async () => {
      applicationContext = await createMockApplicationContext({
        env: {
          STARTING_MONTH: '-6',
        },
      });
      applicationContext.session = await createMockApplicationContextSession({ user });
      applicationContext.featureFlags['cams-role-assignments'] = false;
      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map([[caseId, []]]),
      );
      const syncedCase = MockData.getSyncedCase({ override: { caseId } });
      vi.spyOn(MockMongoRepository.prototype, 'getSyncedCase').mockResolvedValue(syncedCase);
      const searchImpl = (predicate: OfficeUserRolesPredicate) => {
        if (predicate.userId === attorneyJoeNobel.id) {
          return Promise.resolve([officeStaffJoeNobel]);
        } else if (predicate.userId === attorneyJaneSmith.id) {
          return Promise.resolve([officeStaffJaneSmith]);
        } else {
          return Promise.resolve([]);
        }
      };
      vi.spyOn(factory, 'getOfficesRepository').mockReturnValue({
        search: searchImpl,
      } as unknown as OfficesRepository);

      assignmentEventSpy = vi.fn().mockResolvedValue(undefined);
      vi.spyOn(factory, 'getApiToDataflowsGateway').mockReturnValue({
        queueCaseAssignmentEvent: assignmentEventSpy,
        queueCaseReload: vi.fn(),
        queueTrusteeVerificationRemap: vi.fn(),
        queueTrusteeChangeNotification: vi.fn(),
        queueTrusteeDataReportStart: vi.fn(),
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test('should not create assignments if one or more user ids is not found', async () => {
      vi.spyOn(factory, 'getOfficesRepository').mockReturnValue({
        search: (predicate: OfficeUserRolesPredicate) => {
          if (predicate.userId === attorneyJoeNobel.id) {
            return Promise.resolve([officeStaffJoeNobel]);
          } else {
            return Promise.resolve([]);
          }
        },
      } as unknown as OfficesRepository);
      const context = { ...applicationContext };
      context.session = MockData.getManhattanAssignmentManagerSession();
      const assignmentUseCase = new CaseAssignmentUseCase(context);
      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          context,
          caseId,
          assignments,
          role.toString(),
        ),
      ).rejects.toThrow('Invalid assignments found.');
    });

    test('should not create assignments if one or more names do not match', async () => {
      vi.spyOn(factory, 'getOfficesRepository').mockReturnValue({
        search: (predicate: OfficeUserRolesPredicate) => {
          if (predicate.userId === attorneyJoeNobel.id) {
            return Promise.resolve([officeStaffJoeNobel]);
          } else if (predicate.userId === attorneyJaneSmith.id) {
            return Promise.resolve([{ ...officeStaffJaneSmith, name: 'Joe Nobel' }]);
          } else {
            return Promise.resolve([]);
          }
        },
      } as unknown as OfficesRepository);
      const context = { ...applicationContext };
      context.session = MockData.getManhattanAssignmentManagerSession();
      const assignmentUseCase = new CaseAssignmentUseCase(context);
      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          context,
          caseId,
          assignments,
          role.toString(),
        ),
      ).rejects.toThrow('Invalid assignments found.');
    });

    test('should not create assignments if one or more roles do not match', async () => {
      vi.spyOn(factory, 'getOfficesRepository').mockReturnValue({
        search: (predicate: OfficeUserRolesPredicate) => {
          if (predicate.userId === attorneyJoeNobel.id) {
            return Promise.resolve([officeStaffJoeNobel]);
          } else if (predicate.userId === attorneyJaneSmith.id) {
            return Promise.resolve([{ ...officeStaffJaneSmith, roles: [CamsRole.DataVerifier] }]);
          } else {
            return Promise.resolve([]);
          }
        },
      } as unknown as OfficesRepository);
      const context = { ...applicationContext };
      context.session = MockData.getManhattanAssignmentManagerSession();
      const assignmentUseCase = new CaseAssignmentUseCase(context);
      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          context,
          caseId,
          assignments,
          role.toString(),
        ),
      ).rejects.toThrow('Invalid assignments found.');
    });

    test('should log but not reject Promise.all when one of multiple searches fails', async () => {
      vi.spyOn(factory, 'getOfficesRepository').mockReturnValue({
        search: async (predicate: OfficeUserRolesPredicate) => {
          if (predicate.userId === attorneyJoeNobel.id) {
            await delay(200);
            return Promise.resolve([officeStaffJoeNobel]);
          } else {
            return Promise.reject();
          }
        },
      } as unknown as OfficesRepository);
      const context = { ...applicationContext };
      context.session = MockData.getManhattanAssignmentManagerSession();
      const assignmentUseCase = new CaseAssignmentUseCase(context);
      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      const loggerSpy = vi.spyOn(context.logger, 'camsError');
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          context,
          caseId,
          assignments,
          role.toString(),
        ),
      ).rejects.toThrow('Invalid assignments found.');

      expect(loggerSpy).toHaveBeenCalledTimes(1);
    });

    test('should not create assignments if role is not a CamsRole', async () => {
      vi.spyOn(factory, 'getOfficesRepository').mockReturnValue({
        search: (predicate: OfficeUserRolesPredicate) => {
          if (predicate.userId === attorneyJoeNobel.id) {
            return Promise.resolve([officeStaffJoeNobel]);
          } else if (predicate.userId === attorneyJaneSmith.id) {
            return Promise.resolve([officeStaffJaneSmith]);
          } else {
            return Promise.resolve([]);
          }
        },
      } as unknown as OfficesRepository);
      const context = { ...applicationContext };
      context.session = MockData.getManhattanAssignmentManagerSession();
      const assignmentUseCase = new CaseAssignmentUseCase(context);
      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          context,
          caseId,
          assignments,
          'TrialDragon',
        ),
      ).rejects.toThrow('Invalid assignments found.');
    });

    test('should create new case assignments when none exist on the case', async () => {
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );
      const createAssignment = vi
        .spyOn(MockMongoRepository.prototype, 'create')
        .mockImplementation((consolidationOrder: ConsolidationOrder) => {
          return Promise.resolve(
            MockData.getConsolidationOrder({ override: { ...consolidationOrder } }),
          );
        });
      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);
      vi.spyOn(MockMongoRepository.prototype, 'update').mockResolvedValue(randomId);
      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map([[caseId, []]]),
      );

      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      await assignmentUseCase.createTrialAttorneyAssignments(
        applicationContext,
        caseId,
        assignments,
        role.toString(),
      );

      const assignmentOne = {
        caseId,
        userId: attorneyJaneSmith.id,
        name: attorneyJaneSmith.name,
        role,
      };

      const assignmentTwo = {
        caseId,
        userId: attorneyJoeNobel.id,
        name: attorneyJoeNobel.name,
        role,
      };

      expect(createAssignment.mock.calls[0][0]).toEqual(expect.objectContaining(assignmentOne));
      expect(createAssignment.mock.calls[1][0]).toEqual(expect.objectContaining(assignmentTwo));
    });

    test('should add new case assignments on a case with existing assignments', async () => {
      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      const createAssignment = vi
        .spyOn(MockMongoRepository.prototype, 'create')
        .mockImplementation((consolidationOrder: ConsolidationOrder) => {
          return Promise.resolve(
            MockData.getConsolidationOrder({ override: { ...consolidationOrder } }),
          );
        });
      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );

      const assignments = [attorneyJaneSmith, attorneyJoeNobel];

      const assignmentOne = {
        caseId,
        userId: attorneyJaneSmith.id,
        name: attorneyJaneSmith.name,
        role,
      };

      const assignmentTwo = {
        caseId,
        userId: attorneyJoeNobel.id,
        name: attorneyJoeNobel.name,
        role,
      };

      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map([[caseId, [assignmentOne]]]),
      );

      await assignmentUseCase.createTrialAttorneyAssignments(
        applicationContext,
        caseId,
        assignments,
        role.toString(),
      );

      expect(createAssignment.mock.calls[0][0]).toEqual(expect.objectContaining(assignmentTwo));
      expect(createAssignment).toHaveBeenCalledTimes(1);

      const persistedAssignment = createAssignment.mock.calls[0][0];
      expect(persistedAssignment).toEqual(
        expect.objectContaining({
          ...assignmentTwo,
          documentType: 'ASSIGNMENT',
          assignedOn: expect.any(String),
          updatedOn: expect.any(String),
          updatedBy: expect.objectContaining({ id: user.id }),
        }),
      );
      expect(assignmentEventSpy).toHaveBeenCalledTimes(1);
      expect(assignmentEventSpy).toHaveBeenCalledWith(persistedAssignment);
    });

    test('should remove assignments', async () => {
      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);

      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      const updateAssignment = vi
        .spyOn(MockMongoRepository.prototype, 'update')
        .mockResolvedValue(randomId);
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);

      const assignments = [];

      const assignmentOne = {
        caseId,
        userId: attorneyJaneSmith.id,
        name: attorneyJaneSmith.name,
        role,
      };

      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map([[caseId, [assignmentOne]]]),
      );

      await assignmentUseCase.createTrialAttorneyAssignments(
        applicationContext,
        caseId,
        assignments,
        role.toString(),
      );

      expect(updateAssignment).toHaveBeenCalledTimes(1);
      const persistedRemoval = updateAssignment.mock.calls[0][0];
      expect(persistedRemoval).toEqual({ ...assignmentOne, unassignedOn: expect.any(String) });
      expect(assignmentEventSpy).toHaveBeenCalledTimes(1);
      expect(assignmentEventSpy).toHaveBeenCalledWith(persistedRemoval);
    });

    test('should log error and not propagate when queue call throws', async () => {
      assignmentEventSpy.mockRejectedValue(new Error('queue unavailable'));
      const errorSpy = vi.spyOn(applicationContext.logger, 'error');
      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );
      vi.spyOn(MockMongoRepository.prototype, 'create').mockResolvedValue(randomId);
      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);
      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map([[caseId, []]]),
      );

      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          applicationContext,
          caseId,
          [attorneyJaneSmith],
          role.toString(),
        ),
      ).resolves.not.toThrow();

      expect(errorSpy).toHaveBeenCalledWith(
        'CASE-ASSIGNMENT',
        expect.stringContaining('Failed to enqueue staff assignment event'),
        expect.any(Error),
      );
    });

    test('should not do anything if user does not have the CaseAssignmentManager role', async () => {
      const createAssignment = vi
        .spyOn(MockMongoRepository.prototype, 'create')
        .mockImplementation((consolidationOrder: ConsolidationOrder) => {
          return Promise.resolve(
            MockData.getConsolidationOrder({ override: { ...consolidationOrder } }),
          );
        });
      const context = { ...applicationContext };
      context.session = await createMockApplicationContextSession();
      const assignmentUseCase = new CaseAssignmentUseCase(context);
      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map(),
      );

      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          context,
          caseId,
          assignments,
          role.toString(),
        ),
      ).rejects.toThrow('User does not have appropriate access to create assignments.');

      expect(createAssignment).not.toHaveBeenCalled();
    });

    test('should throw when more than one LeadTrialAttorney is assigned', async () => {
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );
      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          applicationContext,
          caseId,
          [attorneyJaneSmith, attorneyJoeNobel],
          CamsRole.LeadTrialAttorney,
        ),
      ).rejects.toThrow('Only one Lead Trial Attorney may be assigned to a case.');
    });

    test('should use TrialAttorney as assignableRole when role is LeadTrialAttorney', async () => {
      const searchSpy = vi.fn().mockImplementation((predicate: OfficeUserRolesPredicate) => {
        if (predicate.userId === attorneyJaneSmith.id) {
          return Promise.resolve([officeStaffJaneSmith]);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(factory, 'getOfficesRepository').mockReturnValue({
        search: searchSpy,
      } as unknown as OfficesRepository);
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );
      vi.spyOn(MockMongoRepository.prototype, 'create').mockImplementation(
        (consolidationOrder: ConsolidationOrder) =>
          Promise.resolve(MockData.getConsolidationOrder({ override: { ...consolidationOrder } })),
      );
      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);

      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      await assignmentUseCase.createTrialAttorneyAssignments(
        applicationContext,
        caseId,
        [attorneyJaneSmith],
        CamsRole.LeadTrialAttorney,
      );

      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ role: CamsRole.TrialAttorney }),
      );
    });

    test('should not remove TrialAttorney assignments when assigning a LeadTrialAttorney', async () => {
      const trialAttorneyRecord = {
        caseId,
        userId: attorneyJoeNobel.id,
        name: attorneyJoeNobel.name,
        role: CamsRole.TrialAttorney,
      };
      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map([[caseId, [trialAttorneyRecord]]]),
      );
      const updateSpy = vi
        .spyOn(MockMongoRepository.prototype, 'update')
        .mockResolvedValue(randomId);
      vi.spyOn(MockMongoRepository.prototype, 'create').mockImplementation(
        (consolidationOrder: ConsolidationOrder) =>
          Promise.resolve(MockData.getConsolidationOrder({ override: { ...consolidationOrder } })),
      );
      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );

      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      await assignmentUseCase.createTrialAttorneyAssignments(
        applicationContext,
        caseId,
        [attorneyJaneSmith],
        CamsRole.LeadTrialAttorney,
      );

      expect(updateSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ role: CamsRole.TrialAttorney }),
      );
    });

    test('should create assignment with LeadTrialAttorney role when role is LeadTrialAttorney', async () => {
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );
      const createSpy = vi
        .spyOn(MockMongoRepository.prototype, 'create')
        .mockImplementation((consolidationOrder: ConsolidationOrder) =>
          Promise.resolve(MockData.getConsolidationOrder({ override: { ...consolidationOrder } })),
        );
      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);

      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      await assignmentUseCase.createTrialAttorneyAssignments(
        applicationContext,
        caseId,
        [attorneyJaneSmith],
        CamsRole.LeadTrialAttorney,
      );

      expect(createSpy.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          caseId,
          userId: attorneyJaneSmith.id,
          name: attorneyJaneSmith.name,
          role: CamsRole.LeadTrialAttorney,
        }),
      );
    });

    test('should keep queueing remaining assignment events after one enqueue fails', async () => {
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({
          override: { caseId, courtDivisionCode: getCourtDivisionCodes(user)[0] },
        }),
      );
      vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
      vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);
      vi.spyOn(MockMongoRepository.prototype, 'create').mockResolvedValue(randomId());

      assignmentEventSpy.mockRejectedValueOnce(new Error('queue unavailable'));
      const errorSpy = vi.spyOn(applicationContext.logger, 'error');

      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      await assignmentUseCase.createTrialAttorneyAssignments(
        applicationContext,
        caseId,
        [attorneyJaneSmith, attorneyJoeNobel],
        role.toString(),
      );

      expect(assignmentEventSpy).toHaveBeenCalledTimes(2);
      expect(assignmentEventSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: attorneyJaneSmith.id }),
      );
      expect(assignmentEventSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: attorneyJoeNobel.id }),
      );
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    test('should not do anything if user does have the CaseAssignmentManager role but not for the correct division', async () => {
      const assignmentUseCase = new CaseAssignmentUseCase(applicationContext);
      vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
        MockData.getCaseDetail({ override: { courtDivisionCode: '0000' } }),
      );
      vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
        new Map(),
      );
      const createAssignment = vi
        .spyOn(MockMongoRepository.prototype, 'create')
        .mockImplementation((consolidationOrder: ConsolidationOrder) => {
          return Promise.resolve(
            MockData.getConsolidationOrder({ override: { ...consolidationOrder } }),
          );
        });

      const assignments = [attorneyJaneSmith, attorneyJoeNobel];
      await expect(
        assignmentUseCase.createTrialAttorneyAssignments(
          applicationContext,
          caseId,
          assignments,
          role.toString(),
        ),
      ).rejects.toThrow(
        'User does not have appropriate access to create assignments for this office.',
      );

      expect(createAssignment).not.toHaveBeenCalled();
    });

    describe('when cams-role-assignments is on', () => {
      const trialAttorneyPermission = (
        attorney: { id: string; name: string },
        regionId: string | null,
        officeCode: string | null,
      ): UserRoleAssignment =>
        MockData.getUserRoleAssignment({
          userId: attorney.id,
          userName: attorney.name,
          role: CamsRole.TrialAttorney,
          regionId,
          officeCode,
        });
      const BUFFALO_OFFICE_CODE = 'USTP_CAMS_Region_2_Office_Buffalo';

      let createAssignment: Mock;
      let permissionsSpy: Mock;

      /** Stubs the permission read: only a Trial Attorney query gets these permissions. */
      /** Trial Attorney permissions, plus the users holding Privileged Identity User. */
      const holdingTrialAttorney = (
        permissions: UserRoleAssignment[],
        privilegedIdentityHolders: { id: string; name: string }[] = [],
      ) =>
        permissionsSpy.mockImplementation((roles: CamsRoleType[]) => {
          if (roles.includes(CamsRole.PrivilegedIdentityUser)) {
            return Promise.resolve(
              privilegedIdentityHolders.map((holder) =>
                MockData.getUserRoleAssignment({
                  userId: holder.id,
                  userName: holder.name,
                  role: CamsRole.PrivilegedIdentityUser,
                  regionId: NO_REGION,
                  officeCode: NO_REGION,
                }),
              ),
            );
          }
          return Promise.resolve(roles.includes(CamsRole.TrialAttorney) ? permissions : []);
        });

      beforeEach(() => {
        applicationContext.featureFlags['cams-role-assignments'] = true;
        vi.spyOn(CaseManagement.prototype, 'getCaseSummary').mockResolvedValue(
          MockData.getCaseDetail({
            override: { courtDivisionCode: getCourtDivisionCodes(user)[0] },
          }),
        );
        vi.spyOn(factory, 'getOfficesRepository').mockImplementation(() => {
          throw new Error('OFFICE_STAFF must not be read when cams-role-assignments is on');
        });
        createAssignment = vi
          .spyOn(MockMongoRepository.prototype, 'create')
          .mockResolvedValue(randomId());
        vi.spyOn(MockMongoRepository.prototype, 'createCaseHistory').mockResolvedValue();
        vi.spyOn(MockMongoRepository.prototype, 'getConsolidation').mockResolvedValue([]);
        permissionsSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles');
        holdingTrialAttorney([
          trialAttorneyPermission(attorneyJaneSmith, '2', null),
          trialAttorneyPermission(attorneyJoeNobel, '2', BUFFALO_OFFICE_CODE),
        ]);
      });

      const assign = (assignees: { id: string; name: string }[], assignRole: CamsRoleType = role) =>
        new CaseAssignmentUseCase(applicationContext).createTrialAttorneyAssignments(
          applicationContext,
          caseId,
          assignees,
          assignRole.toString(),
        );

      test("should assign an attorney who holds Trial Attorney for the case's region", async () => {
        await assign([attorneyJaneSmith]);

        expect(createAssignment).toHaveBeenCalledWith(
          expect.objectContaining({
            caseId,
            userId: attorneyJaneSmith.id,
            name: attorneyJaneSmith.name,
            role,
          }),
        );
      });

      test('should assign several attorneys from one permission read, including one with an all-regions permission', async () => {
        holdingTrialAttorney([
          trialAttorneyPermission(attorneyJaneSmith, '2', null),
          trialAttorneyPermission(attorneyJoeNobel, null, null),
        ]);

        await assign([attorneyJaneSmith, attorneyJoeNobel]);

        expect(createAssignment).toHaveBeenCalledWith(
          expect.objectContaining({ userId: attorneyJaneSmith.id }),
        );
        expect(createAssignment).toHaveBeenCalledWith(
          expect.objectContaining({ userId: attorneyJoeNobel.id }),
        );
        const trialAttorneyReads = permissionsSpy.mock.calls.filter(([roles]) =>
          roles.includes(CamsRole.TrialAttorney),
        );
        expect(trialAttorneyReads).toHaveLength(1);
      });

      test.each([CamsRole.TrialAttorney, CamsRole.LeadTrialAttorney])(
        'should assign a %s whose Trial Attorney permission is No Region',
        async (assignRole) => {
          holdingTrialAttorney([trialAttorneyPermission(attorneyJaneSmith, NO_REGION, NO_REGION)]);

          await assign([attorneyJaneSmith], assignRole);

          expect(createAssignment).toHaveBeenCalledWith(
            expect.objectContaining({ userId: attorneyJaneSmith.id, role: assignRole }),
          );
        },
      );

      // CAMS-943 Slice 3: a No Region permission is not "broader" than an office permission for the
      // same role, so holding another office never hides the attorney from this case's office.
      test('should assign an attorney who holds Trial Attorney with No Region and for another office', async () => {
        holdingTrialAttorney([
          trialAttorneyPermission(attorneyJoeNobel, NO_REGION, NO_REGION),
          trialAttorneyPermission(attorneyJoeNobel, '2', BUFFALO_OFFICE_CODE),
        ]);

        await assign([attorneyJoeNobel]);

        expect(createAssignment).toHaveBeenCalledWith(
          expect.objectContaining({ userId: attorneyJoeNobel.id, role }),
        );
      });

      test("should reject the request when an assignee's Trial Attorney permission is for another office", async () => {
        await expect(assign([attorneyJaneSmith, attorneyJoeNobel])).rejects.toThrow(
          'Invalid assignments found.',
        );

        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should reject the request when the assignee id does not match a permission holder', async () => {
        await expect(assign([{ ...attorneyJaneSmith, id: 'userId-Other' }])).rejects.toThrow(
          'Invalid assignments found.',
        );

        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should match the assignee by id and save the name on their permission', async () => {
        await assign([{ ...attorneyJaneSmith, name: 'Smith, Jane (staff sync)' }]);

        expect(createAssignment).toHaveBeenCalledWith(
          expect.objectContaining({ userId: attorneyJaneSmith.id, name: attorneyJaneSmith.name }),
        );
      });

      test('should leave an existing assignment alone when its stored name differs from the permission name', async () => {
        const updateAssignment = vi.spyOn(MockMongoRepository.prototype, 'update');
        vi.spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases').mockResolvedValue(
          new Map([
            [
              caseId,
              [
                MockData.getAttorneyAssignment({
                  caseId,
                  userId: attorneyJaneSmith.id,
                  name: 'Smith, Jane (staff sync)',
                  role,
                }),
              ],
            ],
          ]),
        );

        await assign([attorneyJaneSmith]);

        expect(updateAssignment).not.toHaveBeenCalled();
        expect(createAssignment).not.toHaveBeenCalled();
        expect(assignmentEventSpy).not.toHaveBeenCalled();
      });

      test('should check a Lead Trial Attorney against Trial Attorney permissions', async () => {
        await assign([attorneyJaneSmith], CamsRole.LeadTrialAttorney);

        expect(createAssignment).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: attorneyJaneSmith.id,
            role: CamsRole.LeadTrialAttorney,
          }),
        );
      });

      test("should accept a tester whose active elevation is Trial Attorney for the case's office", async () => {
        applicationContext.featureFlags['privileged-identity-management'] = true;
        const tester = { id: 'user-tester', name: 'Pat Tester' };
        holdingTrialAttorney([], [tester]);
        vi.spyOn(
          MockMongoRepository.prototype,
          'findActivePrivilegedIdentityUsers',
        ).mockResolvedValue([
          MockData.getPrivilegedIdentityUser({
            ...tester,
            claims: {
              groups: [],
              roles: [CamsRole.TrialAttorney],
              officeCodes: ['USTP_CAMS_Region_2_Office_Manhattan'],
            },
          }),
        ]);

        await assign([tester]);

        expect(createAssignment).toHaveBeenCalledWith(
          expect.objectContaining({ userId: tester.id, name: tester.name }),
        );
      });

      test('should reject a tester whose Privileged Identity User permission was removed', async () => {
        applicationContext.featureFlags['privileged-identity-management'] = true;
        const tester = { id: 'user-tester', name: 'Pat Tester' };
        vi.spyOn(
          MockMongoRepository.prototype,
          'findActivePrivilegedIdentityUsers',
        ).mockResolvedValue([
          MockData.getPrivilegedIdentityUser({
            ...tester,
            claims: {
              groups: [],
              roles: [CamsRole.TrialAttorney],
              officeCodes: ['USTP_CAMS_Region_2_Office_Manhattan'],
            },
          }),
        ]);

        await expect(assign([tester])).rejects.toThrow('Invalid assignments found.');
        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should reject a tester with an active Trial Attorney elevation when privileged-identity-management is off', async () => {
        applicationContext.featureFlags['privileged-identity-management'] = false;
        const tester = { id: 'user-tester', name: 'Pat Tester' };
        holdingTrialAttorney([], [tester]);
        vi.spyOn(
          MockMongoRepository.prototype,
          'findActivePrivilegedIdentityUsers',
        ).mockResolvedValue([
          MockData.getPrivilegedIdentityUser({
            ...tester,
            claims: {
              groups: [],
              roles: [CamsRole.TrialAttorney],
              officeCodes: ['USTP_CAMS_Region_2_Office_Manhattan'],
            },
          }),
        ]);

        await expect(assign([tester])).rejects.toThrow('Invalid assignments found.');
        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should fail with the read error, not as invalid assignments, when elevations cannot be read', async () => {
        applicationContext.featureFlags['privileged-identity-management'] = true;
        vi.spyOn(
          MockMongoRepository.prototype,
          'findActivePrivilegedIdentityUsers',
        ).mockRejectedValue(new Error('users unavailable'));

        await expect(assign([attorneyJaneSmith])).rejects.toThrow('users unavailable');
        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should reject a tester whose elevation is for another office', async () => {
        applicationContext.featureFlags['privileged-identity-management'] = true;
        const tester = { id: 'user-tester', name: 'Pat Tester' };
        holdingTrialAttorney([], [tester]);
        vi.spyOn(
          MockMongoRepository.prototype,
          'findActivePrivilegedIdentityUsers',
        ).mockResolvedValue([
          MockData.getPrivilegedIdentityUser({
            ...tester,
            claims: {
              groups: [],
              roles: [CamsRole.TrialAttorney],
              officeCodes: ['USTP_CAMS_Region_2_Office_Buffalo'],
            },
          }),
        ]);

        await expect(assign([tester])).rejects.toThrow('Invalid assignments found.');
        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should retain an existing Lead Trial Attorney who no longer holds the permission when saved as lead', async () => {
        const updateAssignment = vi.spyOn(MockMongoRepository.prototype, 'update');
        holdingTrialAttorney([]);
        existingAssignments([
          existingAssignment(
            attorneyJaneSmith.id,
            attorneyJaneSmith.name,
            CamsRole.LeadTrialAttorney,
          ),
        ]);

        await assign([attorneyJaneSmith], CamsRole.LeadTrialAttorney);

        expect(updateAssignment).not.toHaveBeenCalled();
        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should reject a Trial Attorney without permission whose existing assignment is a different role', async () => {
        holdingTrialAttorney([]);
        existingAssignments([
          existingAssignment(attorneyJaneSmith.id, attorneyJaneSmith.name, CamsRole.TrialAttorney),
        ]);

        await expect(assign([attorneyJaneSmith], CamsRole.LeadTrialAttorney)).rejects.toThrow(
          'Invalid assignments found.',
        );

        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should reject a new assignee without permission when they have no existing assignment', async () => {
        holdingTrialAttorney([]);
        existingAssignments([]);

        await expect(assign([attorneyJaneSmith])).rejects.toThrow('Invalid assignments found.');

        expect(createAssignment).not.toHaveBeenCalled();
      });

      test('should fail with the read error, not as invalid assignments, when permissions cannot be read', async () => {
        permissionsSpy.mockRejectedValue(new Error('cosmos unavailable'));

        await expect(assign([attorneyJaneSmith])).rejects.toThrow('cosmos unavailable');

        expect(createAssignment).not.toHaveBeenCalled();
      });

      /** Stubs the case's existing assignments; the use case reads these by requested role. */
      const existingAssignments = (assignments: CaseAssignment[]) =>
        vi
          .spyOn(MockMongoRepository.prototype, 'getAssignmentsForCases')
          .mockResolvedValue(new Map([[caseId, assignments]]));

      const existingAssignment = (userId: string, name: string, assignmentRole: CamsRoleType) =>
        MockData.getAttorneyAssignment({ caseId, userId, name, role: assignmentRole });

      test('should retain an existing Trial Attorney who no longer holds the permission', async () => {
        const updateAssignment = vi.spyOn(MockMongoRepository.prototype, 'update');
        holdingTrialAttorney([]);
        existingAssignments([
          existingAssignment(attorneyJaneSmith.id, attorneyJaneSmith.name, CamsRole.TrialAttorney),
        ]);

        await assign([attorneyJaneSmith]);

        expect(updateAssignment).not.toHaveBeenCalled();
        expect(createAssignment).not.toHaveBeenCalled();
      });
    });
  });
});
