import { vi } from 'vitest';
import { createMockApplicationContext } from '../../testing/testing-utilities';
import { AdminUseCase } from './admin';
import MockData from '@common/cams/test-utilities/mock-data';
import { ApplicationContext } from '../../adapters/types/basic';
import { PrivilegedIdentityUser } from '@common/cams/users';
import { randomUUID } from 'node:crypto';
import { getCamsUserReference } from '@common/cams/session';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import { NotFoundError } from '../../common-errors/not-found-error';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import LocalStorageGateway from '../../adapters/gateways/storage/local-storage-gateway';
import { MockOfficesGateway } from '../../testing/mock-gateways/mock.offices.gateway';
import { BadRequestError } from '../../common-errors/bad-request';
import DateHelper from '@common/date-helper';
import { SYSTEM_USER_REFERENCE } from '@common/cams/auditable';
import MockUserGroupGateway from '../../testing/mock-gateways/mock-user-group-gateway';
import factory from '../../factory';
import UsersGroupManagement from '../users/usersGroupManagement';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { NO_REGION } from '@common/cams/user-access';
import { CamsUserReference } from '@common/cams/users';

describe('Admin Use Case', () => {
  let context: ApplicationContext;
  let useCase: AdminUseCase;
  const currentDay = DateHelper.getTodaysIsoDate();
  const futureDate = MockData.someDateAfterThisDate(currentDay, 2);
  const pastDate = MockData.someDateBeforeThisDate(currentDay, 2);

  beforeEach(async () => {
    vi.restoreAllMocks();
    MockMongoRepository.clearRoleAssignments();
    context = await createMockApplicationContext();
    // Tests outside 'with cams-role-assignments on' cover the flag-off (AD group) behaviour.
    context.featureFlags['cams-role-assignments'] = false;
    useCase = new AdminUseCase();
  });

  const MANHATTAN = MOCKED_USTP_OFFICES_ARRAY.find(
    (office) => office.officeCode === 'USTP_CAMS_Region_2_Office_Manhattan',
  )!;
  const HARPER: CamsUserReference = { id: 'okta-harper', name: 'Harper' };
  const INDIGO: CamsUserReference = { id: 'okta-indigo', name: 'Indigo' };
  const BLAKE: CamsUserReference = { id: 'okta-blake', name: 'Blake' };

  async function givenHolds(
    user: CamsUserReference,
    role: CamsRoleType,
    scope: { regionId: string | null; officeCode: string | null } = {
      regionId: NO_REGION,
      officeCode: NO_REGION,
    },
  ) {
    const permission = MockData.getUserRoleAssignment({
      userId: user.id,
      userName: user.name,
      role,
      ...scope,
    });
    await factory.getUserRoleAssignmentRepository(context).create(permission);
    return permission;
  }

  test('should ignore a Privileged Identity User permission without the AD group when the flag is off', async () => {
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id: 'pim-group',
      name: 'USTP CAMS Privileged Identity Management',
      users: [INDIGO],
    });
    await givenHolds(HARPER, CamsRole.PrivilegedIdentityUser);

    expect(await useCase.getPrivilegedIdentityUsers(context)).toEqual([INDIGO]);
    await expect(
      useCase.elevatePrivilegedUser(context, HARPER.id, SYSTEM_USER_REFERENCE, {
        groups: [],
        expires: futureDate,
      }),
    ).rejects.toThrow('User does not have privileged identity permission.');
  });

  test('should add roles and offices to PrivilegedIdentityUser with an expiration in the future', async () => {
    const users = MockData.buildArray(MockData.getCamsUser, 4);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id: randomUUID(),
      name: 'Test User Group',
      users,
    });
    const repoSpy = vi
      .spyOn(MockMongoRepository.prototype, 'putPrivilegedIdentityUser')
      .mockResolvedValue({ id: users[0].id, modifiedCount: 0, upsertedCount: 1 });
    const officeSpy = vi
      .spyOn(MockMongoRepository.prototype, 'putOrExtendOfficeStaff')
      .mockResolvedValue();

    const groups = ['USTP CAMS Case Assignment Manager', 'USTP CAMS Region 2 Office Manhattan'];

    const expected: PrivilegedIdentityUser = {
      id: users[0].id,
      name: users[0].name,
      documentType: 'PRIVILEGED_IDENTITY_USER',
      claims: { groups },
      expires: new Date(futureDate).toISOString(),
    };

    await useCase.elevatePrivilegedUser(context, users[0].id, SYSTEM_USER_REFERENCE, {
      groups,
      expires: futureDate,
    });

    expect(repoSpy).toHaveBeenCalledWith(expected, SYSTEM_USER_REFERENCE);
    expect(officeSpy).toHaveBeenCalled();
  });

  test.each([
    ['a date', '2999-01-01', '2999-01-01T00:00:00.000Z'],
    ['a UTC date and time', '2999-01-01T12:30:00.000Z', '2999-01-01T12:30:00.000Z'],
    ['a UTC date and minute-precision time', '2999-01-01T12:30Z', '2999-01-01T12:30:00.000Z'],
    ['a leap day', '2996-02-29', '2996-02-29T00:00:00.000Z'],
  ])('should store %s expiration as canonical UTC text', async (_caseName, expires, stored) => {
    const users = MockData.buildArray(MockData.getCamsUser, 1);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id: randomUUID(),
      name: 'Test User Group',
      users,
    });
    const repoSpy = vi
      .spyOn(MockMongoRepository.prototype, 'putPrivilegedIdentityUser')
      .mockResolvedValue({ id: users[0].id, modifiedCount: 0, upsertedCount: 1 });
    const officeSpy = vi
      .spyOn(MockMongoRepository.prototype, 'putOrExtendOfficeStaff')
      .mockResolvedValue();

    await useCase.elevatePrivilegedUser(context, users[0].id, SYSTEM_USER_REFERENCE, {
      groups: ['USTP CAMS Case Assignment Manager', 'USTP CAMS Region 2 Office Manhattan'],
      expires,
    });

    expect(repoSpy).toHaveBeenCalledWith(
      expect.objectContaining({ expires: stored }),
      SYSTEM_USER_REFERENCE,
    );
    expect(officeSpy).toHaveBeenCalledWith(expect.any(String), expect.anything(), stored);
  });

  const privilegedIdentityUserFailureCases = [
    ['no expiration', undefined],
    ['today expiration', currentDay],
    ['past expiration', pastDate],
    ['an unparseable expiration', 'abc'],
    ['a calendar-invalid date', '2999-02-31'],
    ['a date with an out-of-range month and day', '2999-13-45'],
    // Stored expirations are compared as text, so only formats whose text order is time order pass.
    ['an expiration with a time zone offset', '2999-01-01T00:00:00+05:00'],
  ];
  test.each(privilegedIdentityUserFailureCases)(
    'should throw bad request with %s',
    async (_caseName: string, expires: string | undefined) => {
      const users = MockData.buildArray(MockData.getCamsUser, 4);
      const user = users[0];

      vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
        id: randomUUID(),
        name: 'Test User Group',
        users,
      });
      const repoSpy = vi.spyOn(MockMongoRepository.prototype, 'putPrivilegedIdentityUser');
      const officeSpy = vi.spyOn(MockMongoRepository.prototype, 'putOrExtendOfficeStaff');

      const groups = ['USTP CAMS Case Assignment Manager', 'USTP CAMS Region 2 Office Manhattan'];

      await expect(
        useCase.elevatePrivilegedUser(context, user.id, SYSTEM_USER_REFERENCE, {
          groups,
          expires,
        }),
      ).rejects.toThrow(BadRequestError);
      expect(repoSpy).not.toHaveBeenCalled();
      expect(officeSpy).not.toHaveBeenCalled();
    },
  );

  test('should throw an error if elevatePrivilegedUser fails to upsert the user', async () => {
    const user = MockData.getCamsUser();
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id: 'groupId',
      name: 'Test User Group',
      users: [user],
    });

    vi.spyOn(MockMongoRepository.prototype, 'putPrivilegedIdentityUser').mockResolvedValue({
      id: null,
      modifiedCount: 0,
      upsertedCount: 0,
    });

    await expect(
      useCase.elevatePrivilegedUser(context, user.id, SYSTEM_USER_REFERENCE, {
        groups: [],
        expires: MockData.someDateAfterThisDate(new Date().toISOString()),
      }),
    ).rejects.toThrow('Failed to add privileged identity user.');
  });

  test('should throw an error if the user is not an privileged identity user', async () => {
    const userId = 'non-privileged identity-user';
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id: 'groupId',
      name: 'Test User Group',
      users: [MockData.getCamsUser()],
    });

    await expect(
      useCase.elevatePrivilegedUser(context, userId, SYSTEM_USER_REFERENCE, {
        groups: [],
        expires: MockData.someDateAfterThisDate(new Date().toISOString()),
      }),
    ).rejects.toThrow('User does not have privileged identity permission.');
  });

  test('should throw an error if no users exist in the privileged identity user group', async () => {
    const userId = 'non-privileged identity-user';
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id: 'groupId',
      name: 'Test User Group',
      users: [],
    });

    await expect(
      useCase.elevatePrivilegedUser(context, userId, SYSTEM_USER_REFERENCE, {
        groups: [],
        expires: MockData.someDateAfterThisDate(new Date().toISOString()),
      }),
    ).rejects.toThrow('User does not have privileged identity permission.');

    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id: 'groupId',
      name: 'Test User Group',
      users: undefined,
    });

    await expect(
      useCase.elevatePrivilegedUser(context, userId, SYSTEM_USER_REFERENCE, {
        groups: [],
        expires: MockData.someDateAfterThisDate(new Date().toISOString()),
      }),
    ).rejects.toThrow('User does not have privileged identity permission.');
  });

  test('should return privileged identity users', async () => {
    const id = 'test-group';
    const name = 'Test User Group';
    const users = MockData.buildArray(MockData.getCamsUser, 4);
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
      id,
      name,
      users,
    });

    const result = await useCase.getPrivilegedIdentityUsers(context);
    const expected = users.map((user) => getCamsUserReference(user));
    expect(result).toEqual(expected);
  });

  test('should throw errors encountered calling getUserGroupWithUsers', async () => {
    vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockRejectedValue(
      new Error('Boom'),
    );
    await expect(useCase.getPrivilegedIdentityUsers(context)).rejects.toThrow(
      'Unable to get privileged identity users.',
    );
  });

  test('should return an PrivilegedIdentityUser for a given user Id', async () => {
    const user: PrivilegedIdentityUser = {
      documentType: 'PRIVILEGED_IDENTITY_USER',
      ...MockData.getCamsUserReference(),
      claims: { groups: [] },
      expires: '2026-01-01',
    };
    vi.spyOn(MockMongoRepository.prototype, 'getPrivilegedIdentityUser').mockResolvedValue(user);

    const result = await useCase.getPrivilegedIdentityUser(context, user.id);
    expect(result).toEqual(user);
  });

  test('should throw a NotFound error if the user is not found', async () => {
    const error = new NotFoundError('ADMIN-USE-CASE');
    vi.spyOn(MockMongoRepository.prototype, 'getPrivilegedIdentityUser').mockRejectedValue(error);

    await expect(useCase.getPrivilegedIdentityUser(context, 'invalidUserId')).rejects.toThrow(
      NotFoundError,
    );
  });

  test('should throw an error if an error is encountered with getPrivilegedIdentityUser', async () => {
    const error = new Error('some unknown error');
    vi.spyOn(MockMongoRepository.prototype, 'getPrivilegedIdentityUser').mockRejectedValue(error);

    await expect(useCase.getPrivilegedIdentityUser(context, 'invalidUserId')).rejects.toThrow(
      expect.objectContaining({
        message: 'Unknown Error',
        status: 500,
        module: 'ADMIN-USE-CASE',
        originalError: expect.stringContaining('Error: some unknown error'),
      }),
    );
  });

  test('should return a list of valid IdP groups names', async () => {
    const roleGroups = Array.from(LocalStorageGateway.getRoleMapping().keys());
    const officeGroups = MOCKED_USTP_OFFICES_ARRAY.map((office) => office.idpGroupName);

    const actual = await useCase.getRoleAndOfficeGroupNames(context);

    expect(actual.roles).toEqual(expect.arrayContaining(roleGroups));
    expect(actual.offices).toEqual(expect.arrayContaining(officeGroups));
  });

  test('should throw an error if an error is encountered with getPrivilegedIdentityClaimGroups', async () => {
    const error = new Error('some unknown error');
    vi.spyOn(MockOfficesGateway.prototype, 'getOffices').mockRejectedValue(error);

    await expect(useCase.getRoleAndOfficeGroupNames(context)).rejects.toThrow(
      expect.objectContaining({
        message: 'Unknown Error',
        status: 500,
        module: 'ADMIN-USE-CASE',
        originalError: expect.stringContaining('Error: some unknown error'),
      }),
    );
  });

  test('should delete privileged identity user', async () => {
    const deleteSpy = vi
      .spyOn(MockMongoRepository.prototype, 'deletePrivilegedIdentityUser')
      .mockResolvedValue();
    const userId = 'user-id';
    await useCase.deletePrivilegedIdentityUser(context, userId);
    expect(deleteSpy).toHaveBeenCalledWith(userId);
  });

  test('should throw when error is encountered during delete of privileged identity user', async () => {
    const error = new Error('some unknown error');
    const deleteSpy = vi
      .spyOn(MockMongoRepository.prototype, 'deletePrivilegedIdentityUser')
      .mockRejectedValue(error);

    const userId = 'user-id';
    await expect(useCase.deletePrivilegedIdentityUser(context, userId)).rejects.toThrow();
    expect(deleteSpy).toHaveBeenCalledWith(userId);
  });

  describe('with cams-role-assignments on', () => {
    beforeEach(async () => {
      context.featureFlags['cams-role-assignments'] = true;
      // Indigo is in the AD group only; the AD group must no longer decide.
      vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
        id: 'pim-group',
        name: 'USTP CAMS Privileged Identity Management',
        users: [INDIGO],
      });
      await givenHolds(HARPER, CamsRole.PrivilegedIdentityUser);
    });

    test('should list the holders of the Privileged Identity User permission, once each, by name', async () => {
      await givenHolds(BLAKE, CamsRole.PrivilegedIdentityUser, {
        regionId: '2',
        officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
      });
      await givenHolds(BLAKE, CamsRole.PrivilegedIdentityUser, { regionId: '3', officeCode: null });
      await givenHolds(INDIGO, CamsRole.TrialAttorney);

      expect(await useCase.getPrivilegedIdentityUsers(context)).toEqual([BLAKE, HARPER]);
    });

    test('should store an elevation as CAMS roles and office codes, and write no AD-era office staff', async () => {
      const repoSpy = vi
        .spyOn(MockMongoRepository.prototype, 'putPrivilegedIdentityUser')
        .mockResolvedValue({ id: HARPER.id, modifiedCount: 0, upsertedCount: 1 });
      const officeStaffSpy = vi.spyOn(MockMongoRepository.prototype, 'putOrExtendOfficeStaff');
      const officeLookupSpy = vi.spyOn(UsersGroupManagement, 'getOfficesFromGroupNames');

      await useCase.elevatePrivilegedUser(context, HARPER.id, SYSTEM_USER_REFERENCE, {
        // AD group names that would write office staff with the flag off.
        groups: ['USTP CAMS Trial Attorney', MANHATTAN.idpGroupName],
        roles: [CamsRole.TrialAttorney],
        officeCodes: [MANHATTAN.officeCode],
        expires: futureDate,
      });

      expect(repoSpy).toHaveBeenCalledWith(
        {
          ...HARPER,
          documentType: 'PRIVILEGED_IDENTITY_USER',
          claims: {
            groups: [],
            roles: [CamsRole.TrialAttorney],
            officeCodes: [MANHATTAN.officeCode],
          },
          expires: new Date(futureDate).toISOString(),
        },
        SYSTEM_USER_REFERENCE,
      );
      expect(officeStaffSpy).not.toHaveBeenCalled();
      expect(officeLookupSpy).not.toHaveBeenCalled();
    });

    test.each([
      {
        request: 'AD group names instead of roles and offices',
        claims: { groups: ['USTP CAMS Trial Attorney', MANHATTAN.idpGroupName] },
      },
      {
        request: 'Super User',
        claims: { roles: [CamsRole.SuperUser], officeCodes: [MANHATTAN.officeCode] },
      },
      {
        request: 'Privileged Identity User',
        claims: { roles: [CamsRole.PrivilegedIdentityUser], officeCodes: [MANHATTAN.officeCode] },
      },
      {
        request: 'roles but no office codes',
        claims: { roles: [CamsRole.TrialAttorney] },
      },
      {
        request: 'one allowed role beside Super User',
        claims: {
          roles: [CamsRole.TrialAttorney, CamsRole.SuperUser],
          officeCodes: [MANHATTAN.officeCode],
        },
      },
      {
        request: 'an office that does not exist',
        claims: { roles: [CamsRole.TrialAttorney], officeCodes: ['NOT_AN_OFFICE'] },
      },
      {
        request: 'one existing office beside one that does not exist',
        claims: {
          roles: [CamsRole.TrialAttorney],
          officeCodes: [MANHATTAN.officeCode, 'NOT_AN_OFFICE'],
        },
      },
      {
        request: 'no roles',
        claims: { roles: [], officeCodes: [MANHATTAN.officeCode] },
      },
      {
        request: 'no offices',
        claims: { roles: [CamsRole.TrusteeAdmin], officeCodes: [] },
      },
    ])('should refuse, storing nothing, an elevation with $request', async ({ claims }) => {
      const repoSpy = vi.spyOn(MockMongoRepository.prototype, 'putPrivilegedIdentityUser');

      await expect(
        useCase.elevatePrivilegedUser(context, HARPER.id, SYSTEM_USER_REFERENCE, {
          ...claims,
          expires: futureDate,
        }),
      ).rejects.toThrow(
        'An elevation needs at least one CAMS role other than Super User and Privileged Identity User, and at least one existing office.',
      );
      expect(repoSpy).not.toHaveBeenCalled();
    });

    test('should refuse an AD group member who holds no Privileged Identity User permission', async () => {
      const repoSpy = vi.spyOn(MockMongoRepository.prototype, 'putPrivilegedIdentityUser');

      await expect(
        useCase.elevatePrivilegedUser(context, INDIGO.id, SYSTEM_USER_REFERENCE, {
          groups: [],
          expires: futureDate,
        }),
      ).rejects.toThrow('User does not have privileged identity permission.');
      expect(repoSpy).not.toHaveBeenCalled();
    });

    test('should neither list nor elevate a user whose Privileged Identity User permission was removed', async () => {
      const removed = await givenHolds(BLAKE, CamsRole.PrivilegedIdentityUser);
      await factory.getUserRoleAssignmentRepository(context).deactivate(removed);

      expect(await useCase.getPrivilegedIdentityUsers(context)).toEqual([HARPER]);
      await expect(
        useCase.elevatePrivilegedUser(context, BLAKE.id, SYSTEM_USER_REFERENCE, {
          groups: [],
          expires: futureDate,
        }),
      ).rejects.toThrow('User does not have privileged identity permission.');
    });
  });
});
