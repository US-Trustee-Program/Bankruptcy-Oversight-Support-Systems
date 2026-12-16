import { vi, Mock, Mocked } from 'vitest';
import StaffUseCase from './staff';
import { ApplicationContext } from '../../adapters/types/basic';
import { UserGroupsRepository } from '../gateways.types';
import { UserGroup } from '@common/cams/users';
import factory from '../../factory';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { CamsRole, CamsRoleType, OversightRoles } from '@common/cams/roles';
import MockData from '@common/cams/test-utilities/mock-data';
import { NO_REGION } from '@common/cams/user-access';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { MockOfficesGateway } from '../../testing/mock-gateways/mock.offices.gateway';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import { StorageGateway } from '../../adapters/types/storage';

describe('StaffUseCase', () => {
  let mockApplicationContext: ApplicationContext;
  let mockUserGroupsRepository: Mocked<UserGroupsRepository>;
  let mockStorageGateway: Mocked<StorageGateway>;
  let staffUseCase: StaffUseCase;

  beforeEach(async () => {
    vi.restoreAllMocks();
    mockApplicationContext = await createMockApplicationContext();
    mockApplicationContext.featureFlags['cams-role-assignments'] = false;

    // Create mock repositories
    mockUserGroupsRepository = {
      getUserGroupsByNames: vi.fn(),
      upsertUserGroupsBatch: vi.fn(),
      release: vi.fn(),
    };

    mockStorageGateway = {
      getRoleMapping: vi.fn().mockReturnValue(
        new Map([
          ['USTP CAMS Trial Attorney', CamsRole.OversightAttorney],
          ['USTP CAMS Auditor', CamsRole.OversightAuditor],
          ['USTP CAMS Paralegal', CamsRole.OversightParalegal],
          ['USTP CAMS Super User', CamsRole.SuperUser], // Non-oversight role
        ]),
      ),
      get: vi.fn(),
      getPrivilegedIdentityUserRoleGroupName: vi.fn(),
      getCamsUsersGroupName: vi.fn(),
    };

    // Mock factory functions using spyOn
    vi.spyOn(factory, 'getUserGroupsRepository').mockReturnValue(mockUserGroupsRepository);
    vi.spyOn(factory, 'getStorageGateway').mockReturnValue(mockStorageGateway);

    staffUseCase = new StaffUseCase(mockApplicationContext);
  });

  describe('getOversightStaff', () => {
    test('should return oversight staff grouped by role', async () => {
      const mockGroups: UserGroup[] = [
        {
          id: '1',
          groupName: 'USTP CAMS Trial Attorney',
          users: [
            { id: 'u1', name: 'Attorney 1' },
            { id: 'u2', name: 'Attorney 2' },
          ],
        },
        {
          id: '2',
          groupName: 'USTP CAMS Auditor',
          users: [{ id: 'u3', name: 'Auditor 1' }],
        },
        {
          id: '3',
          groupName: 'USTP CAMS Paralegal',
          users: [{ id: 'u4', name: 'Paralegal 1' }],
        },
      ];

      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue(mockGroups);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        [CamsRole.OversightAttorney]: [
          { id: 'u1', name: 'Attorney 1', roles: [CamsRole.OversightAttorney] },
          { id: 'u2', name: 'Attorney 2', roles: [CamsRole.OversightAttorney] },
        ],
        [CamsRole.OversightAuditor]: [
          { id: 'u3', name: 'Auditor 1', roles: [CamsRole.OversightAuditor] },
        ],
        [CamsRole.OversightParalegal]: [
          { id: 'u4', name: 'Paralegal 1', roles: [CamsRole.OversightParalegal] },
        ],
      });
    });

    test('should call getUserGroupsByNames with oversight group names only', async () => {
      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue([]);

      await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(mockUserGroupsRepository.getUserGroupsByNames).toHaveBeenCalledWith(
        mockApplicationContext,
        expect.arrayContaining([
          'USTP CAMS Trial Attorney',
          'USTP CAMS Auditor',
          'USTP CAMS Paralegal',
        ]),
      );

      // Should NOT include non-oversight roles
      const calledWith = mockUserGroupsRepository.getUserGroupsByNames.mock.calls[0][1];
      expect(calledWith).not.toContain('USTP CAMS Super User');
    });

    test('should handle empty user arrays gracefully', async () => {
      const mockGroups: UserGroup[] = [
        { id: '1', groupName: 'USTP CAMS Trial Attorney', users: [] },
      ];

      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue(mockGroups);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        TrialAttorney: [],
        Auditor: [],
        Paralegal: [],
      });
    });

    test('should handle when no groups are found', async () => {
      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue([]);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        TrialAttorney: [],
        Auditor: [],
        Paralegal: [],
      });
    });

    test('should log retrieved group count', async () => {
      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue([
        { id: '1', groupName: 'USTP CAMS Trial Attorney', users: [] },
        { id: '2', groupName: 'USTP CAMS Auditor', users: [] },
      ]);
      const loggerSpy = vi.spyOn(mockApplicationContext.logger, 'info');

      await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(loggerSpy).toHaveBeenCalledWith('STAFF-USE-CASE', 'Retrieved 2 oversight role groups');
    });

    test('should handle repository errors gracefully', async () => {
      const expectedError = new Error('Database connection failed');
      mockUserGroupsRepository.getUserGroupsByNames.mockRejectedValue(expectedError);

      await expect(staffUseCase.getOversightStaff(mockApplicationContext)).rejects.toThrow(
        'Database connection failed',
      );
      expect(mockUserGroupsRepository.getUserGroupsByNames).toHaveBeenCalledWith(
        mockApplicationContext,
        expect.any(Array),
      );
    });

    test('should skip groups with no matching role in mapping', async () => {
      const mockGroups: UserGroup[] = [
        {
          id: '1',
          groupName: 'USTP CAMS Trial Attorney',
          users: [{ id: 'u1', name: 'Attorney 1' }],
        },
        {
          id: '2',
          groupName: 'Unknown Group Name',
          users: [{ id: 'u2', name: 'Unknown User' }],
        },
      ];

      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue(mockGroups);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        [CamsRole.OversightAttorney]: [
          { id: 'u1', name: 'Attorney 1', roles: [CamsRole.OversightAttorney] },
        ],
        [CamsRole.OversightAuditor]: [],
        [CamsRole.OversightParalegal]: [],
      });
      // Unknown group should be skipped, not throw an error
    });

    test('should call factory methods with correct context', async () => {
      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue([]);

      await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(factory.getStorageGateway).toHaveBeenCalledWith(mockApplicationContext);
      expect(mockUserGroupsRepository.getUserGroupsByNames).toHaveBeenCalled();
    });

    test('should handle partial data with some roles having users and others empty', async () => {
      const mockGroups: UserGroup[] = [
        {
          id: '1',
          groupName: 'USTP CAMS Trial Attorney',
          users: [{ id: 'u1', name: 'Attorney 1' }],
        },
        {
          id: '2',
          groupName: 'USTP CAMS Auditor',
          users: [],
        },
        {
          id: '3',
          groupName: 'USTP CAMS Paralegal',
          users: [
            { id: 'u2', name: 'Paralegal 1' },
            { id: 'u3', name: 'Paralegal 2' },
          ],
        },
      ];

      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue(mockGroups);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        [CamsRole.OversightAttorney]: [
          { id: 'u1', name: 'Attorney 1', roles: [CamsRole.OversightAttorney] },
        ],
        [CamsRole.OversightAuditor]: [],
        [CamsRole.OversightParalegal]: [
          { id: 'u2', name: 'Paralegal 1', roles: [CamsRole.OversightParalegal] },
          { id: 'u3', name: 'Paralegal 2', roles: [CamsRole.OversightParalegal] },
        ],
      });
    });

    test('should return empty result when no oversight roles are configured', async () => {
      // Mock storage gateway with no oversight roles in mapping
      mockStorageGateway.getRoleMapping.mockReturnValue(
        new Map([
          ['USTP CAMS Super User', CamsRole.SuperUser], // Only non-oversight role
        ]),
      );

      const loggerSpy = vi.spyOn(mockApplicationContext.logger, 'info');

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        TrialAttorney: [],
        Auditor: [],
        Paralegal: [],
      });
      expect(loggerSpy).toHaveBeenCalledWith(
        'STAFF-USE-CASE',
        'No oversight role groups configured in storage, returning empty result',
      );
      expect(mockUserGroupsRepository.getUserGroupsByNames).not.toHaveBeenCalled();
    });

    test('should handle groups with undefined users property', async () => {
      const mockGroups: UserGroup[] = [
        {
          id: '1',
          groupName: 'USTP CAMS Trial Attorney',
          users: undefined,
        },
      ];

      mockUserGroupsRepository.getUserGroupsByNames.mockResolvedValue(mockGroups);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        [CamsRole.OversightAttorney]: [],
        [CamsRole.OversightAuditor]: [],
        [CamsRole.OversightParalegal]: [],
      });
    });
  });

  describe('getOversightStaff when cams-role-assignments is on', () => {
    let permissionsSpy: Mock;

    beforeEach(() => {
      mockApplicationContext.featureFlags['cams-role-assignments'] = true;
      permissionsSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles');
    });

    test('should list the holders of each oversight role from their permissions', async () => {
      const attorney = MockData.getUserRoleAssignment({
        userName: 'Ann Attorney',
        email: 'ann.attorney@example.com',
        role: CamsRole.OversightAttorney,
      });
      const auditor = MockData.getUserRoleAssignment({
        userName: 'Al Auditor',
        role: CamsRole.OversightAuditor,
        regionId: null,
        officeCode: null,
      });
      permissionsSpy.mockResolvedValue([attorney, auditor]);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result).toEqual({
        [CamsRole.OversightAttorney]: [
          {
            id: attorney.userId,
            name: 'Ann Attorney',
            email: 'ann.attorney@example.com',
            roles: [CamsRole.OversightAttorney],
          },
        ],
        [CamsRole.OversightAuditor]: [
          {
            id: auditor.userId,
            name: 'Al Auditor',
            email: auditor.email,
            roles: [CamsRole.OversightAuditor],
          },
        ],
        [CamsRole.OversightParalegal]: [],
      });
    });

    test('should read only the oversight roles and not the synced AD groups', async () => {
      permissionsSpy.mockResolvedValue([]);

      await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(permissionsSpy).toHaveBeenCalledWith([...OversightRoles]);
      expect(mockUserGroupsRepository.getUserGroupsByNames).not.toHaveBeenCalled();
    });

    test('should list a tester under their elevated oversight role when privileged-identity-management is on', async () => {
      mockApplicationContext.featureFlags['privileged-identity-management'] = true;
      permissionsSpy.mockImplementation((roles: CamsRoleType[]) =>
        Promise.resolve(
          roles.includes(CamsRole.PrivilegedIdentityUser)
            ? [
                MockData.getUserRoleAssignment({
                  userId: 'user-tester',
                  role: CamsRole.PrivilegedIdentityUser,
                  regionId: NO_REGION,
                  officeCode: NO_REGION,
                }),
              ]
            : [],
        ),
      );
      vi.spyOn(
        MockMongoRepository.prototype,
        'findActivePrivilegedIdentityUsers',
      ).mockResolvedValue([
        MockData.getPrivilegedIdentityUser({
          id: 'user-tester',
          name: 'Pat Tester',
          claims: {
            groups: [],
            roles: [CamsRole.Auditor],
            officeCodes: ['USTP_CAMS_Region_2_Office_Manhattan'],
          },
        }),
      ]);
      vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockResolvedValue(
        MOCKED_USTP_OFFICES_ARRAY,
      );

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result[CamsRole.OversightAuditor]).toEqual([
        expect.objectContaining({ id: 'user-tester', name: 'Pat Tester' }),
      ]);
    });

    test.each([
      { read: 'elevations', elevationsFail: true, officesFail: false },
      { read: 'offices', elevationsFail: false, officesFail: true },
    ])(
      'should not hide a failed $read read as a shorter staff list',
      async ({ elevationsFail, officesFail }) => {
        mockApplicationContext.featureFlags['privileged-identity-management'] = true;
        permissionsSpy.mockResolvedValue([]);
        const readFailure = new Error('read failed');
        vi.spyOn(
          MockMongoRepository.prototype,
          'findActivePrivilegedIdentityUsers',
        ).mockImplementation(async () => {
          if (elevationsFail) throw readFailure;
          return [];
        });
        vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockImplementation(async () => {
          if (officesFail) throw readFailure;
          return MOCKED_USTP_OFFICES_ARRAY;
        });

        await expect(staffUseCase.getOversightStaff(mockApplicationContext)).rejects.toThrow(
          'read failed',
        );
      },
    );

    test('should neither load offices nor read elevations when privileged-identity-management is off', async () => {
      mockApplicationContext.featureFlags['privileged-identity-management'] = false;
      permissionsSpy.mockResolvedValue([]);
      const elevationsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findActivePrivilegedIdentityUsers')
        .mockResolvedValue([
          MockData.getPrivilegedIdentityUser({
            id: 'user-tester',
            name: 'Pat Tester',
            claims: {
              groups: [],
              roles: [CamsRole.Auditor],
              officeCodes: ['USTP_CAMS_Region_2_Office_Manhattan'],
            },
          }),
        ]);
      const officesSpy = vi
        .spyOn(MockOfficesGateway.prototype, 'getOffices')
        .mockResolvedValue(MOCKED_USTP_OFFICES_ARRAY);

      const result = await staffUseCase.getOversightStaff(mockApplicationContext);

      expect(result[CamsRole.OversightAuditor]).toEqual([]);
      expect(elevationsSpy).not.toHaveBeenCalled();
      expect(officesSpy).not.toHaveBeenCalled();
    });

    test('should not hide a failed permission read as an empty staff list', async () => {
      permissionsSpy.mockRejectedValue(new Error('cosmos unavailable'));

      await expect(staffUseCase.getOversightStaff(mockApplicationContext)).rejects.toThrow(
        'cosmos unavailable',
      );
    });
  });
});
