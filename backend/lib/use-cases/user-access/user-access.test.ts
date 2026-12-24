import { MockInstance, vi } from 'vitest';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext, getTheThrownError } from '../../testing/testing-utilities';
import { MockMongoRepository } from '../../testing/mock-gateways/mock-mongo.repository';
import MockUserGroupGateway from '../../testing/mock-gateways/mock-user-group-gateway';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { getCamsUserReference } from '@common/cams/session';
import { CamsUserReference } from '@common/cams/users';
import { AD_MIGRATION_USER_REFERENCE, AD_OFFBOARDING_USER_REFERENCE } from '@common/cams/auditable';
import {
  RoleAssignmentAuditEntry,
  PermissionRemovalRequest,
  ReplacementLink,
  NO_REGION,
  RoleAssignmentGrantRequest,
  UserRoleAssignment,
} from '@common/cams/user-access';
import { MOCKED_USTP_OFFICE_DATA_MAP } from '@common/cams/test-utilities/offices.mock';
import { UserAccessUseCase, resetCamsUsersCache } from './user-access';
import { CamsError } from '../../common-errors/cams-error';
import { TooManyRequestsError } from '../../common-errors/too-many-requests-error';
import { MockOfficesGateway } from '../../testing/mock-gateways/mock.offices.gateway';
import factory from '../../factory';

const MANHATTAN = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Manhattan')!;
const BUFFALO = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_2_Office_Buffalo')!;
const SEATTLE = MOCKED_USTP_OFFICE_DATA_MAP.get('USTP_CAMS_Region_18_Office_Seattle')!;

const FIFTEEN_MINUTES = 15 * 60 * 1000;

const members: CamsUserReference[] = [
  { id: 'user-c', name: 'Charlie Carter', email: 'charlie@example.com' },
  { id: 'user-a', name: 'Alice Adams', email: 'alice@example.com' },
  { id: 'user-b', name: 'Bob Baker', email: 'bob.baker@example.com' },
];

function assignmentFor(
  userId: string,
  office: { regionId: string; officeCode: string },
): UserRoleAssignment {
  return {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: `${userId}-${office.officeCode}`,
    userId,
    userName: 'irrelevant',
    role: CamsRole.TrialAttorney,
    regionId: office.regionId,
    officeCode: office.officeCode,
    assignedBy: 'super-1',
    assignedByName: 'Super User',
    assignedAt: '2026-11-01T00:00:00.000Z',
    active: true,
    activeKey: `TrialAttorney|${office.regionId}|${office.officeCode}`,
  };
}

function scopedAssignmentFor(
  userId: string,
  regionId: string | null,
  role: CamsRoleType = CamsRole.TrialAttorney,
): UserRoleAssignment {
  const scope = regionId ?? 'national';
  return {
    ...assignmentFor(userId, { regionId: regionId ?? '', officeCode: '' }),
    id: `${userId}-${role}-${scope}`,
    role,
    regionId,
    officeCode: null,
    activeKey: `${role}|${regionId ?? '*'}|*`,
  };
}

describe('UserAccessUseCase', () => {
  let context: ApplicationContext;
  let useCase: UserAccessUseCase;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetCamsUsersCache();
    MockMongoRepository.clearRoleAssignments();
    context = await createMockApplicationContext();
    useCase = new UserAccessUseCase(context);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function spyOnMembers(users: CamsUserReference[] = members) {
    return vi
      .spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers')
      .mockResolvedValue({ id: 'group-1', name: 'USTP Cams Users', users });
  }

  /** For a change to Alice Adams made by the signed-in user. */
  function expectAuditFailureLoggedWithoutNames(
    errorSpy: MockInstance,
    attemptedAudit: RoleAssignmentAuditEntry,
  ) {
    const { userName, performedByName, ...auditWithoutNames } = attemptedAudit;
    expect(userName).toEqual('Alice Adams');
    expect(performedByName).toEqual(context.session.user.name);
    expect(errorSpy).toHaveBeenCalledWith(
      'USER-ACCESS-USE-CASE',
      expect.stringContaining('ROLE_ASSIGNMENT_AUDIT write failed'),
      { audit: auditWithoutNames },
    );
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(userName);
    expect(logged).not.toContain(performedByName);
  }

  describe('getCamsUsers', () => {
    test('should return a page of members ordered by name with the total count', async () => {
      spyOnMembers();

      const result = await useCase.getCamsUsers(context, { limit: 2, offset: 0 });

      expect(result.totalCount).toEqual(3);
      expect(result.data.map((user) => user.name)).toEqual(['Alice Adams', 'Bob Baker']);
    });

    test('should return the requested offset', async () => {
      spyOnMembers();

      const result = await useCase.getCamsUsers(context, { limit: 2, offset: 2 });

      expect(result.totalCount).toEqual(3);
      expect(result.data.map((user) => user.name)).toEqual(['Charlie Carter']);
    });

    test('should read the group that lists every CAMS user', async () => {
      const groupSpy = spyOnMembers();

      await useCase.getCamsUsers(context, { limit: 20, offset: 0 });

      expect(groupSpy).toHaveBeenCalledWith(expect.anything(), 'USTP Cams Users');
    });

    test.each([
      { filter: { name: 'BAKER' }, expected: ['Bob Baker'] },
      { filter: { name: 'a' }, expected: ['Alice Adams', 'Bob Baker', 'Charlie Carter'] },
      { filter: { email: 'Bob.Baker@' }, expected: ['Bob Baker'] },
      { filter: { name: 'alice', email: 'charlie' }, expected: [] },
    ])('should filter members case-insensitively by $filter', async ({ filter, expected }) => {
      spyOnMembers();

      const result = await useCase.getCamsUsers(context, { limit: 20, offset: 0, ...filter });

      expect(result.data.map((user) => user.name)).toEqual(expected);
      expect(result.totalCount).toEqual(expected.length);
    });

    test('should filter before paging', async () => {
      spyOnMembers();

      const result = await useCase.getCamsUsers(context, { limit: 1, offset: 0, name: 'BAKER' });

      expect(result.data.map((user) => user.name)).toEqual(['Bob Baker']);
    });

    test('should return only the id, name and email of each member', async () => {
      const oktaUser = { ...members[0], roles: [CamsRole.SuperUser], offices: [MANHATTAN] };
      spyOnMembers([oktaUser]);

      const result = await useCase.getCamsUsers(context, { limit: 20, offset: 0 });

      expect(result.data).toEqual([{ ...members[0], permissions: [] }]);
    });

    test('should return no users when the group has no members', async () => {
      vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockResolvedValue({
        id: 'group-1',
        name: 'USTP Cams Users',
      });

      const result = await useCase.getCamsUsers(context, { limit: 20, offset: 0 });

      expect(result).toEqual({ data: [], totalCount: 0 });
    });

    test('should not fail on members without an email when filtering by email', async () => {
      spyOnMembers([{ id: 'user-x', name: 'No Email' }, ...members]);

      const result = await useCase.getCamsUsers(context, {
        limit: 20,
        offset: 0,
        email: 'alice',
      });

      expect(result.data.map((user) => user.name)).toEqual(['Alice Adams']);
    });

    test('should attach each user their active permissions ordered by region then office', async () => {
      spyOnMembers();
      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findActiveByUserIds')
        .mockResolvedValue([
          assignmentFor('user-a', SEATTLE),
          assignmentFor('user-b', MANHATTAN),
          assignmentFor('user-a', MANHATTAN),
          assignmentFor('user-a', BUFFALO),
        ]);

      const result = await useCase.getCamsUsers(context, { limit: 2, offset: 0 });

      expect(findSpy).toHaveBeenCalledWith(['user-a', 'user-b']);
      expect(result.data).toEqual([
        {
          ...members[1],
          permissions: [
            assignmentFor('user-a', BUFFALO),
            assignmentFor('user-a', MANHATTAN),
            assignmentFor('user-a', SEATTLE),
          ],
        },
        { ...members[2], permissions: [assignmentFor('user-b', MANHATTAN)] },
      ]);
    });

    test('should list an unscoped permission, such as Super User, before office permissions', async () => {
      spyOnMembers();
      const superUser: UserRoleAssignment = {
        ...assignmentFor('user-a', MANHATTAN),
        id: 'super',
        role: CamsRole.SuperUser,
        regionId: null,
        officeCode: null,
        activeKey: 'SuperUser|*|*',
      };
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([
        assignmentFor('user-a', MANHATTAN),
        superUser,
      ]);

      const result = await useCase.getCamsUsers(context, { limit: 1, offset: 0 });

      expect(result.data[0].permissions).toEqual([superUser, assignmentFor('user-a', MANHATTAN)]);
    });

    test('should fetch the member list at most once every 15 minutes but read permissions every time', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-03T12:00:00Z'));
      const groupSpy = spyOnMembers();
      const findSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds');

      await useCase.getCamsUsers(context, { limit: 20, offset: 0 });
      vi.setSystemTime(Date.now() + FIFTEEN_MINUTES - 1);
      await useCase.getCamsUsers(context, { limit: 20, offset: 0 });

      expect(groupSpy).toHaveBeenCalledTimes(1);
      expect(findSpy).toHaveBeenCalledTimes(2);

      vi.setSystemTime(Date.now() + 1);
      await useCase.getCamsUsers(context, { limit: 20, offset: 0 });

      expect(groupSpy).toHaveBeenCalledTimes(2);
    });

    test('should log whether the member list came from the cache', async () => {
      spyOnMembers();
      const debugSpy = vi.spyOn(context.logger, 'debug');

      await useCase.getCamsUsers(context, { limit: 20, offset: 0 });
      await useCase.getCamsUsers(context, { limit: 20, offset: 0 });

      const messages = debugSpy.mock.calls
        .map(([, message]) => message)
        .filter((message) => message.includes('member list'));
      expect(messages).toEqual([
        expect.stringContaining('cache miss'),
        expect.stringContaining('cache hit'),
      ]);
    });

    test('should not cache a failed member list read', async () => {
      const groupSpy = vi
        .spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers')
        .mockRejectedValueOnce(new Error('Okta unavailable'))
        .mockResolvedValueOnce({ id: 'group-1', name: 'USTP Cams Users', users: members });

      await expect(useCase.getCamsUsers(context, { limit: 20, offset: 0 })).rejects.toThrow();
      const result = await useCase.getCamsUsers(context, { limit: 20, offset: 0 });

      expect(groupSpy).toHaveBeenCalledTimes(2);
      expect(result.totalCount).toEqual(3);
    });
  });

  async function hold(...assignments: UserRoleAssignment[]) {
    const repository = factory.getUserRoleAssignmentRepository(context);
    for (const assignment of assignments) await repository.create(assignment);
  }

  describe('getCamsUsers filtered by region and office', () => {
    const inManhattan = { regionId: MANHATTAN.regionId, officeCode: MANHATTAN.officeCode };
    const manhattan = { limit: 20, offset: 0, scopes: [inManhattan] };

    test('should return only members holding a matching permission, with only those', async () => {
      spyOnMembers();
      const matching = assignmentFor('user-b', MANHATTAN);
      await hold(matching, assignmentFor('user-b', BUFFALO), assignmentFor('user-a', BUFFALO));

      const result = await useCase.getCamsUsers(context, manhattan);

      expect(result).toEqual({
        data: [{ ...members[2], permissions: [matching] }],
        totalCount: 1,
      });
    });

    test('should filter before paging and count every matching member', async () => {
      spyOnMembers();
      await hold(assignmentFor('user-b', MANHATTAN), assignmentFor('user-c', MANHATTAN));

      const result = await useCase.getCamsUsers(context, { ...manhattan, limit: 1, offset: 1 });

      expect(result.data.map((user) => user.name)).toEqual(['Charlie Carter']);
      expect(result.totalCount).toEqual(2);
    });

    test('should match any selection and sort permissions by region then office', async () => {
      spyOnMembers();
      const seattle = assignmentFor('user-a', SEATTLE);
      const buffalo = assignmentFor('user-a', BUFFALO);
      await hold(seattle, buffalo, assignmentFor('user-b', SEATTLE));

      const result = await useCase.getCamsUsers(context, {
        limit: 20,
        offset: 0,
        scopes: [
          { regionId: SEATTLE.regionId, officeCode: SEATTLE.officeCode },
          { regionId: BUFFALO.regionId, officeCode: BUFFALO.officeCode },
        ],
      });

      expect(result.data.map((user) => user.name)).toEqual(['Alice Adams', 'Bob Baker']);
      expect(result.data[0].permissions).toEqual([buffalo, seattle]);
    });

    test.each([
      { selection: 'an office', scopes: [inManhattan], expected: 'Alice Adams' },
      {
        selection: 'a whole region',
        scopes: [{ regionId: MANHATTAN.regionId, officeCode: 'all' }],
        expected: 'Bob Baker',
      },
    ])('should match only the exact scope of $selection', async ({ scopes, expected }) => {
      spyOnMembers();
      await hold(
        assignmentFor('user-a', MANHATTAN),
        scopedAssignmentFor('user-b', MANHATTAN.regionId),
        scopedAssignmentFor('user-c', null),
      );

      const result = await useCase.getCamsUsers(context, { limit: 20, offset: 0, scopes });

      expect(result.data.map((user) => user.name)).toEqual([expected]);
    });

    test('should list no one when no permission matches', async () => {
      spyOnMembers();
      await hold(assignmentFor('user-a', BUFFALO));

      const result = await useCase.getCamsUsers(context, manhattan);

      expect(result).toEqual({ data: [], totalCount: 0 });
    });

    test('should not list a member who matches the name but not the scope', async () => {
      spyOnMembers();
      await hold(assignmentFor('user-a', BUFFALO), assignmentFor('user-b', MANHATTAN));

      const result = await useCase.getCamsUsers(context, { ...manhattan, name: 'alice' });

      expect(result).toEqual({ data: [], totalCount: 0 });
    });

    test('should match All Regions to national and unscoped permissions only', async () => {
      spyOnMembers();
      await hold(
        scopedAssignmentFor('user-a', null, CamsRole.SuperUser),
        scopedAssignmentFor('user-b', null, CamsRole.PrivilegedIdentityUser),
        scopedAssignmentFor('user-c', null),
        scopedAssignmentFor('user-a', MANHATTAN.regionId),
      );

      const result = await useCase.getCamsUsers(context, {
        ...manhattan,
        scopes: [{ regionId: 'all', officeCode: 'all' }],
      });

      expect(result.data.map((user) => user.name)).toEqual([
        'Alice Adams',
        'Bob Baker',
        'Charlie Carter',
      ]);
      expect(result.data[0].permissions.map((p) => p.role)).toEqual([CamsRole.SuperUser]);
    });

    test('should match No Region to No Region permissions only', async () => {
      spyOnMembers();
      await hold(
        assignmentFor('user-a', { regionId: 'none', officeCode: 'none' }),
        scopedAssignmentFor('user-b', null),
      );

      const result = await useCase.getCamsUsers(context, {
        ...manhattan,
        scopes: [{ regionId: 'none', officeCode: 'none' }],
      });

      expect(result.data.map((user) => user.name)).toEqual(['Alice Adams']);
    });

    test.each([{ name: 'bob' }, { email: 'bob.baker@' }])(
      'should require a member to match %j as well',
      async (filter) => {
        spyOnMembers();
        await hold(assignmentFor('user-a', MANHATTAN), assignmentFor('user-b', MANHATTAN));

        const result = await useCase.getCamsUsers(context, { ...manhattan, ...filter });

        expect(result.data.map((user) => user.name)).toEqual(['Bob Baker']);
      },
    );

    test('should leave out permission holders who are not CAMS users and inactive permissions', async () => {
      spyOnMembers();
      await hold(assignmentFor('departed', MANHATTAN), {
        ...assignmentFor('user-a', MANHATTAN),
        active: false,
      });

      const result = await useCase.getCamsUsers(context, manhattan);

      expect(result).toEqual({ data: [], totalCount: 0 });
    });
  });

  describe('getCamsUsers filtered by role', () => {
    const inManhattan = { regionId: MANHATTAN.regionId, officeCode: MANHATTAN.officeCode };
    const paging = { limit: 20, offset: 0 };

    test('should list every holder of the role, with only their matching permissions', async () => {
      spyOnMembers();
      const superUser = scopedAssignmentFor('user-b', null, CamsRole.SuperUser);
      await hold(superUser, assignmentFor('user-b', MANHATTAN), assignmentFor('user-a', MANHATTAN));

      const result = await useCase.getCamsUsers(context, {
        ...paging,
        roles: [CamsRole.SuperUser],
      });

      expect(result).toEqual({
        data: [{ ...members[2], permissions: [superUser] }],
        totalCount: 1,
      });
    });

    test('should match any of several roles, before paging, and count every match', async () => {
      spyOnMembers();
      await hold(
        scopedAssignmentFor('user-a', null, CamsRole.Paralegal),
        scopedAssignmentFor('user-b', null, CamsRole.SuperUser),
        scopedAssignmentFor('user-c', null, CamsRole.Auditor),
      );

      const result = await useCase.getCamsUsers(context, {
        limit: 1,
        offset: 1,
        roles: [CamsRole.SuperUser, CamsRole.Auditor],
      });

      expect(result.data.map((user) => user.name)).toEqual(['Charlie Carter']);
      expect(result.totalCount).toEqual(2);
    });

    test('should require the role and the scope on the same permission', async () => {
      spyOnMembers();
      const paralegalInManhattan = {
        ...assignmentFor('user-b', MANHATTAN),
        role: CamsRole.Paralegal,
      };
      await hold(
        assignmentFor('user-a', MANHATTAN),
        { ...assignmentFor('user-a', BUFFALO), role: CamsRole.Paralegal },
        paralegalInManhattan,
      );

      const result = await useCase.getCamsUsers(context, {
        ...paging,
        scopes: [inManhattan],
        roles: [CamsRole.Paralegal],
      });

      expect(result).toEqual({
        data: [{ ...members[2], permissions: [paralegalInManhattan] }],
        totalCount: 1,
      });
    });

    test.each([{ name: 'bob' }, { email: 'bob.baker@' }])(
      'should require a member to match %j as well as the role',
      async (filter) => {
        spyOnMembers();
        await hold(assignmentFor('user-a', MANHATTAN), assignmentFor('user-b', MANHATTAN));

        const result = await useCase.getCamsUsers(context, {
          ...paging,
          ...filter,
          roles: [CamsRole.TrialAttorney],
        });

        expect(result.data.map((user) => user.name)).toEqual(['Bob Baker']);
      },
    );

    test('should list everyone when the filters are empty', async () => {
      spyOnMembers();
      await hold(assignmentFor('user-a', MANHATTAN));

      const result = await useCase.getCamsUsers(context, { ...paging, scopes: [], roles: [] });

      expect(result.totalCount).toEqual(3);
    });
  });

  describe('grantPermission', () => {
    const request: RoleAssignmentGrantRequest = {
      userId: 'user-a',
      role: CamsRole.TrialAttorney,
      regionId: MANHATTAN.regionId,
      officeCode: MANHATTAN.officeCode,
    };

    function spyOnWrites() {
      return {
        createSpy: vi
          .spyOn(MockMongoRepository.prototype, 'create')
          .mockImplementation((item) => Promise.resolve(item)),
        traceSpy: vi.spyOn(context.observability, 'completeTrace'),
      };
    }

    const auditWrites = (createSpy: ReturnType<typeof spyOnWrites>['createSpy']) =>
      createSpy.mock.calls
        .map(([item]) => item)
        .filter((item) => item.documentType === 'ROLE_ASSIGNMENT_AUDIT');

    function spyOnHeld(...held: UserRoleAssignment[][]) {
      const spy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserAndRole');
      held.forEach((permissions) => spy.mockResolvedValueOnce(permissions));
      return spy.mockResolvedValue([]);
    }

    test('should write the permission, then its audit record, then a telemetry event', async () => {
      spyOnMembers();
      const heldSpy = spyOnHeld();
      const { createSpy, traceSpy } = spyOnWrites();
      const invalidateSpy = vi.spyOn(MockMongoRepository.prototype, 'deleteByUserId');
      const performer = getCamsUserReference(context.session.user);

      const { result, created } = await useCase.grantPermission(context, request);

      const expectedAssignment: UserRoleAssignment = {
        documentType: 'USER_ROLE_ASSIGNMENT',
        id: expect.any(String),
        userId: 'user-a',
        userName: 'Alice Adams',
        email: 'alice@example.com',
        role: CamsRole.TrialAttorney,
        regionId: MANHATTAN.regionId,
        officeCode: MANHATTAN.officeCode,
        assignedBy: performer.id,
        assignedByName: performer.name,
        assignedAt: expect.any(String),
        active: true,
        activeKey: `TrialAttorney|${MANHATTAN.regionId}|${MANHATTAN.officeCode}`,
      };
      const permission = result.permission;
      const expectedAudit: RoleAssignmentAuditEntry = {
        documentType: 'ROLE_ASSIGNMENT_AUDIT',
        id: expect.any(String),
        assignmentId: permission.id,
        action: 'CREATED',
        userId: 'user-a',
        userName: 'Alice Adams',
        role: CamsRole.TrialAttorney,
        regionId: MANHATTAN.regionId,
        officeCode: MANHATTAN.officeCode,
        performedBy: performer.id,
        performedByName: performer.name,
        performedAt: permission.assignedAt,
        previousState: null,
        newState: {
          role: CamsRole.TrialAttorney,
          regionId: MANHATTAN.regionId,
          officeCode: MANHATTAN.officeCode,
          active: true,
        },
        replacedByAssignmentId: null,
      };

      expect(created).toBe(true);
      expect(result).toEqual({ permission: expectedAssignment, replaced: [] });
      expect(heldSpy).toHaveBeenCalledWith('user-a', CamsRole.TrialAttorney);
      expect(createSpy).toHaveBeenCalledTimes(2);
      expect(createSpy).toHaveBeenNthCalledWith(1, expectedAssignment);
      expect(createSpy).toHaveBeenNthCalledWith(2, expectedAudit);
      expect(createSpy.mock.calls[1][0].id).not.toEqual(permission.id);
      expect(traceSpy).toHaveBeenCalledWith(
        expect.anything(),
        'RoleAssignmentAudit',
        expect.objectContaining({
          success: true,
          properties: expect.objectContaining({
            action: 'CREATED',
            assignmentId: permission.id,
            userId: 'user-a',
            role: CamsRole.TrialAttorney,
            regionId: MANHATTAN.regionId,
            officeCode: MANHATTAN.officeCode,
            performedBy: performer.id,
            replacedByAssignmentId: '',
          }),
        }),
        undefined,
        expect.anything(),
      );
      const { properties } = traceSpy.mock.calls[0][2];
      expect(properties).not.toHaveProperty('userName');
      expect(properties).not.toHaveProperty('performedByName');
      expect(invalidateSpy).toHaveBeenCalledWith('user-a');
    });

    test('should keep the grant and log a searchable error when cached sessions cannot be cleared', async () => {
      spyOnMembers();
      spyOnHeld();
      spyOnWrites();
      vi.spyOn(MockMongoRepository.prototype, 'deleteByUserId').mockRejectedValue(
        new Error('cache unavailable'),
      );
      const errorSpy = vi.spyOn(context.logger, 'error');

      const { created } = await useCase.grantPermission(context, request);

      expect(created).toBe(true);
      expect(errorSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        'USER_SESSION_CACHE_INVALIDATION failed: cache unavailable',
        { userId: 'user-a' },
      );
    });

    test('should write nothing but still clear cached sessions when the user already holds the permission', async () => {
      spyOnMembers();
      const held = assignmentFor('user-a', MANHATTAN);
      spyOnHeld([assignmentFor('user-a', BUFFALO), held]);
      const { createSpy, traceSpy } = spyOnWrites();
      const deactivateSpy = vi.spyOn(MockMongoRepository.prototype, 'deactivate');
      const invalidateSpy = vi.spyOn(MockMongoRepository.prototype, 'deleteByUserId');

      const outcome = await useCase.grantPermission(context, request);

      expect(outcome).toEqual({ result: { permission: held, replaced: [] }, created: false });
      expect(createSpy).not.toHaveBeenCalled();
      expect(deactivateSpy).not.toHaveBeenCalled();
      expect(traceSpy).not.toHaveBeenCalled();
      // Re-granting an already-held permission still calls invalidateSessions: a prior grant's
      // invalidation may have failed, and this is the retry.
      expect(invalidateSpy).toHaveBeenCalledWith('user-a');
    });

    test('should treat a permission another grant just wrote as already held', async () => {
      spyOnMembers();
      const written = assignmentFor('user-a', MANHATTAN);
      spyOnHeld([], [written]);
      const { createSpy, traceSpy } = spyOnWrites();
      createSpy.mockResolvedValueOnce(null);

      const outcome = await useCase.grantPermission(context, request);

      expect(outcome).toEqual({ result: { permission: written, replaced: [] }, created: false });
      expect(auditWrites(createSpy)).toEqual([]);
      expect(traceSpy).not.toHaveBeenCalled();
    });

    test('should fail when a duplicate permission reported by the database cannot be found', async () => {
      spyOnMembers();
      spyOnHeld([], []);
      const { createSpy, traceSpy } = spyOnWrites();
      createSpy.mockResolvedValueOnce(null);

      const error = await getTheThrownError(() => useCase.grantPermission(context, request));

      expect(error).toEqual(
        expect.objectContaining({ status: 500, message: 'Unable to create role assignment.' }),
      );
      expect(auditWrites(createSpy)).toEqual([]);
      expect(traceSpy).not.toHaveBeenCalled();
    });

    test('should take the performer from the session, never from the request body', async () => {
      spyOnMembers();
      spyOnHeld();
      const { createSpy } = spyOnWrites();
      const forged = {
        ...request,
        assignedBy: 'attacker',
        performedBy: 'attacker',
        activeKey: 'forged',
      };

      const { result } = await useCase.grantPermission(context, forged);

      expect(result.permission.assignedBy).toEqual(context.session.user.id);
      expect(createSpy.mock.calls[1][0].performedBy).toEqual(context.session.user.id);
      expect(result.permission).not.toHaveProperty('performedBy');
      expect(result.permission.activeKey).toEqual(
        `TrialAttorney|${MANHATTAN.regionId}|${MANHATTAN.officeCode}`,
      );
    });

    test.each([
      {
        case: 'a user who is not a CAMS user',
        change: { userId: 'stranger' },
        message: /^The user is not a CAMS user\.$/,
      },
      {
        case: 'an unknown office',
        change: { officeCode: 'NOPE' },
        message: /^The office does not exist\.$/,
      },
      {
        case: 'an office outside the given region',
        change: { regionId: SEATTLE.regionId },
        message: /^The office is not in that region\.$/,
      },
      {
        case: 'an office without its region',
        change: { regionId: 'all' },
        message: /^An office needs its region\.$/,
      },
      {
        case: 'an unknown region',
        change: { regionId: '99', officeCode: 'all' },
        message: /^The region does not exist\.$/,
      },
      {
        case: 'a Super User grant for one office',
        change: { role: CamsRole.SuperUser },
        message: /^Super User has no region or office\.$/,
      },
      {
        case: 'a Super User grant for one office in every region',
        change: { role: CamsRole.SuperUser, regionId: 'all' },
        message: /^Super User has no region or office\.$/,
      },
      {
        case: 'a Super User grant for a region',
        change: { role: CamsRole.SuperUser, officeCode: 'all' },
        message: /^Super User has no region or office\.$/,
      },
      {
        case: 'a Super User grant for No Region',
        change: { role: CamsRole.SuperUser, regionId: 'none', officeCode: 'none' },
        message: /^Super User has no region or office\.$/,
      },
      {
        case: 'a Privileged Identity User grant for one office',
        change: { role: CamsRole.PrivilegedIdentityUser },
        message: /^Privileged Identity User has no region or office\.$/,
      },
      {
        case: 'a Privileged Identity User grant for a region',
        change: { role: CamsRole.PrivilegedIdentityUser, officeCode: 'all' },
        message: /^Privileged Identity User has no region or office\.$/,
      },
      {
        case: 'a Privileged Identity User grant for No Region',
        change: { role: CamsRole.PrivilegedIdentityUser, regionId: 'none', officeCode: 'none' },
        message: /^Privileged Identity User has no region or office\.$/,
      },
      {
        case: 'No Region with an office',
        change: { regionId: 'none' },
        message: /^No Region must be none for both region and office\.$/,
      },
      {
        case: 'No Region with every office',
        change: { regionId: 'none', officeCode: 'all' },
        message: /^No Region must be none for both region and office\.$/,
      },
      {
        case: 'no office in a region',
        change: { officeCode: 'none' },
        message: /^No Region must be none for both region and office\.$/,
      },
      {
        case: 'no office in every region',
        change: { regionId: 'all', officeCode: 'none' },
        message: /^No Region must be none for both region and office\.$/,
      },
    ])('should reject $case with a 400 and write nothing', async ({ change, message }) => {
      spyOnMembers();
      spyOnHeld();
      const { createSpy, traceSpy } = spyOnWrites();

      const error = await getTheThrownError(() =>
        useCase.grantPermission(context, { ...request, ...change }),
      );

      expect(error).toEqual(expect.objectContaining({ status: 400 }));
      expect(error.message).toMatch(message);
      expect(createSpy).not.toHaveBeenCalled();
      expect(traceSpy).not.toHaveBeenCalled();
    });

    test('should reject a missing request body with a 400 that says why', async () => {
      const error = await getTheThrownError(() =>
        useCase.grantPermission(context, undefined as unknown as RoleAssignmentGrantRequest),
      );

      expect(error).toEqual(
        expect.objectContaining({ status: 400, message: 'Value must be an object.' }),
      );
    });

    test('should keep the grant, log a searchable error with the audit record minus real names, and report the audit as failed when the audit write fails', async () => {
      spyOnMembers();
      spyOnHeld();
      const { createSpy, traceSpy } = spyOnWrites();
      createSpy.mockImplementation(async (item) => {
        if (item.documentType === 'ROLE_ASSIGNMENT_AUDIT') throw new Error('cosmos unavailable');
        return item;
      });
      const errorSpy = vi.spyOn(context.logger, 'error');

      const { result, created } = await useCase.grantPermission(context, request);

      const [attemptedAudit] = auditWrites(createSpy);
      expect(created).toBe(true);
      expect(createSpy).toHaveBeenCalledWith(result.permission);
      expect(attemptedAudit).toEqual(
        expect.objectContaining({
          assignmentId: result.permission.id,
          replacedByAssignmentId: null,
        }),
      );
      expectAuditFailureLoggedWithoutNames(errorSpy, attemptedAudit);
      // The telemetry event still records the grant, flagged as an audit that was not saved.
      expect(traceSpy).toHaveBeenCalledWith(
        expect.anything(),
        'RoleAssignmentAudit',
        expect.objectContaining({ success: false }),
        undefined,
        expect.anything(),
      );
    });

    test('should keep the grant and log when the telemetry event fails', async () => {
      spyOnMembers();
      spyOnHeld();
      spyOnWrites().traceSpy.mockImplementation(() => {
        throw new Error('telemetry down');
      });
      const errorSpy = vi.spyOn(context.logger, 'error');

      const { result } = await useCase.grantPermission(context, request);

      expect(result.permission.userId).toEqual('user-a');
      expect(errorSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        'RoleAssignmentAudit telemetry failed: telemetry down',
        { auditId: expect.any(String) },
      );
    });

    test('should write no audit record or telemetry when the permission write fails', async () => {
      spyOnMembers();
      spyOnHeld();
      const { createSpy, traceSpy } = spyOnWrites();
      createSpy.mockRejectedValue(
        new CamsError('X', { message: 'Unable to create role assignment.' }),
      );

      await expect(useCase.grantPermission(context, request)).rejects.toThrow(
        'Unable to create role assignment.',
      );
      expect(auditWrites(createSpy)).toEqual([]);
      expect(traceSpy).not.toHaveBeenCalled();
    });

    test('should leave overlapping permissions in place when the new permission cannot be saved', async () => {
      spyOnMembers();
      spyOnHeld([scopedAssignmentFor('user-a', MANHATTAN.regionId)]);
      spyOnWrites().createSpy.mockRejectedValue(
        new CamsError('X', { message: 'Unable to create role assignment.' }),
      );
      const deactivateSpy = vi.spyOn(MockMongoRepository.prototype, 'deactivate');

      await expect(useCase.grantPermission(context, request)).rejects.toThrow(
        'Unable to create role assignment.',
      );
      expect(deactivateSpy).not.toHaveBeenCalled();
    });

    test('should change nothing when a Super User is granted Super User again', async () => {
      spyOnMembers();
      const held: UserRoleAssignment = {
        ...scopedAssignmentFor('user-a', null),
        role: CamsRole.SuperUser,
        activeKey: 'SuperUser|*|*',
      };
      spyOnHeld([held]);
      const { createSpy, traceSpy } = spyOnWrites();
      const deactivateSpy = vi.spyOn(MockMongoRepository.prototype, 'deactivate');

      const outcome = await useCase.grantPermission(context, {
        ...request,
        role: CamsRole.SuperUser,
        regionId: 'all',
        officeCode: 'all',
      });

      expect(outcome).toEqual({ result: { permission: held, replaced: [] }, created: false });
      expect(createSpy).not.toHaveBeenCalled();
      expect(deactivateSpy).not.toHaveBeenCalled();
      expect(traceSpy).not.toHaveBeenCalled();
    });

    describe('with a performer given, as the AD migration grants', () => {
      // A dataflow has no signed-in session.
      const dataflowContext = () => ({ ...context, session: undefined }) as ApplicationContext;

      test('should name the performer on the permission and its audit, with no signed-in session', async () => {
        spyOnMembers();
        spyOnHeld();
        const { createSpy } = spyOnWrites();

        const { result } = await useCase.grantPermission(
          dataflowContext(),
          request,
          AD_MIGRATION_USER_REFERENCE,
        );

        expect(result.permission).toEqual(
          expect.objectContaining({
            assignedBy: 'AD-MIGRATION',
            assignedByName: 'Initial Migration from AD',
          }),
        );
        expect(auditWrites(createSpy)).toEqual([
          expect.objectContaining({
            performedBy: 'AD-MIGRATION',
            performedByName: 'Initial Migration from AD',
          }),
        ]);
      });

      test('should not let a performer bypass role validation', async () => {
        spyOnMembers();
        const { createSpy } = spyOnWrites();

        const error = await getTheThrownError(() =>
          useCase.grantPermission(
            context,
            { ...request, role: 'NotARole' as CamsRoleType },
            AD_MIGRATION_USER_REFERENCE,
          ),
        );

        expect(error).toEqual(
          expect.objectContaining({ status: 400, message: '$.role: A valid role is required.' }),
        );
        expect(createSpy).not.toHaveBeenCalled();
      });
    });

    // Unscoped, as Super User: a region or office would add offices to the session that its
    // elevations then combine with, beyond what the staff lists show.
    test('should grant Privileged Identity User from the Permissions screen with no region or office', async () => {
      spyOnMembers();
      spyOnHeld();
      spyOnWrites();

      const { result, created } = await useCase.grantPermission(context, {
        ...request,
        role: CamsRole.PrivilegedIdentityUser,
        regionId: 'all',
        officeCode: 'all',
      });

      expect(created).toBe(true);
      expect(result.permission).toEqual(
        expect.objectContaining({
          role: CamsRole.PrivilegedIdentityUser,
          regionId: null,
          officeCode: null,
          assignedBy: context.session.user.id,
        }),
      );
    });

    describe('scopes', () => {
      test.each([
        {
          scope: 'a whole region',
          change: { officeCode: 'all' },
          role: CamsRole.TrialAttorney,
          expected: { regionId: MANHATTAN.regionId, officeCode: null },
        },
        {
          scope: 'every region',
          change: { regionId: 'all', officeCode: 'all' },
          role: CamsRole.TrialAttorney,
          expected: { regionId: null, officeCode: null },
        },
        {
          scope: 'Super User, which has no region or office',
          change: { regionId: 'all', officeCode: 'all' },
          role: CamsRole.SuperUser,
          expected: { regionId: null, officeCode: null },
        },
        {
          scope: 'No Region',
          change: { regionId: 'none', officeCode: 'none' },
          role: CamsRole.TrialAttorney,
          expected: { regionId: 'none', officeCode: 'none' },
        },
        {
          scope: 'No Region for another role',
          change: { regionId: 'none', officeCode: 'none' },
          role: CamsRole.TrusteeAdmin,
          expected: { regionId: 'none', officeCode: 'none' },
        },
      ])('should grant $scope', async ({ change, role, expected }) => {
        spyOnMembers();
        spyOnHeld();
        const { createSpy } = spyOnWrites();

        const { result, created } = await useCase.grantPermission(context, {
          ...request,
          ...change,
          role,
        });

        expect(created).toBe(true);
        expect(result.permission).toEqual(
          expect.objectContaining({
            role,
            ...expected,
            activeKey: `${role}|${expected.regionId ?? '*'}|${expected.officeCode ?? '*'}`,
          }),
        );
        expect(auditWrites(createSpy)).toEqual([
          expect.objectContaining({ action: 'CREATED', ...expected }),
        ]);
      });
    });

    describe('the overlap rule', () => {
      const REGION_2 = { regionId: MANHATTAN.regionId, officeCode: 'all' };
      const NATIONAL = { regionId: 'all', officeCode: 'all' };

      function spyOnDeactivate() {
        return vi
          .spyOn(MockMongoRepository.prototype, 'deactivate')
          .mockImplementation((p: UserRoleAssignment) =>
            Promise.resolve({ ...p, active: false, activeKey: `inactive|${p.id}` }),
          );
      }

      test('should replace the narrower permissions a broader grant covers, each with its own audit', async () => {
        spyOnMembers();
        const manhattan = assignmentFor('user-a', MANHATTAN);
        const buffalo = assignmentFor('user-a', BUFFALO);
        const seattle = assignmentFor('user-a', SEATTLE);
        spyOnHeld([manhattan, buffalo, seattle]);
        const { createSpy, traceSpy } = spyOnWrites();
        const deactivateSpy = spyOnDeactivate();
        const performer = getCamsUserReference(context.session.user);

        const { result, created } = await useCase.grantPermission(context, {
          ...request,
          ...REGION_2,
        });

        expect(created).toBe(true);
        expect(deactivateSpy.mock.calls.map(([p]) => p.id)).toEqual([manhattan.id, buffalo.id]);
        expect(result.replaced).toEqual([
          { ...buffalo, active: false, activeKey: `inactive|${buffalo.id}` },
          { ...manhattan, active: false, activeKey: `inactive|${manhattan.id}` },
        ]);
        const deactivations = auditWrites(createSpy).filter((a) => a.action === 'DEACTIVATED');
        expect(deactivations).toEqual(
          [manhattan, buffalo].map((replaced) => ({
            documentType: 'ROLE_ASSIGNMENT_AUDIT',
            id: expect.any(String),
            assignmentId: replaced.id,
            action: 'DEACTIVATED',
            userId: replaced.userId,
            userName: replaced.userName,
            role: replaced.role,
            regionId: replaced.regionId,
            officeCode: replaced.officeCode,
            performedBy: performer.id,
            performedByName: performer.name,
            performedAt: result.permission.assignedAt,
            previousState: {
              role: replaced.role,
              regionId: replaced.regionId,
              officeCode: replaced.officeCode,
              active: true,
            },
            newState: {
              role: replaced.role,
              regionId: replaced.regionId,
              officeCode: replaced.officeCode,
              active: false,
            },
            replacedByAssignmentId: result.permission.id,
            replacedByRegionId: MANHATTAN.regionId,
            replacedByOfficeCode: null,
          })),
        );
        expect(traceSpy).toHaveBeenCalledTimes(3); // one CREATED, two DEACTIVATED
      });

      test('should list replaced permissions ordered by region, then office', async () => {
        spyOnMembers();
        spyOnHeld([
          assignmentFor('user-a', SEATTLE),
          assignmentFor('user-a', MANHATTAN),
          assignmentFor('user-a', BUFFALO),
        ]);
        spyOnWrites();
        spyOnDeactivate();

        const { result } = await useCase.grantPermission(context, { ...request, ...NATIONAL });

        // Region 2 before Region 18 (numeric, not string, order); within Region 2, by office.
        expect(result.replaced.map((p) => p.officeCode)).toEqual([
          BUFFALO.officeCode,
          MANHATTAN.officeCode,
          SEATTLE.officeCode,
        ]);
      });

      test.each([
        {
          case: 'a narrower grant replaces the region-wide one',
          held: () => scopedAssignmentFor('user-a', MANHATTAN.regionId),
          grant: {},
        },
        {
          case: 'a narrower grant replaces the national one',
          held: () => scopedAssignmentFor('user-a', null),
          grant: {},
        },
        {
          case: 'a national grant replaces a region-wide one',
          held: () => scopedAssignmentFor('user-a', '3'),
          grant: NATIONAL,
        },
      ])('should replace overlapping permissions: $case', async ({ held, grant }) => {
        spyOnMembers();
        const existing = held();
        spyOnHeld([existing]);
        const { createSpy } = spyOnWrites();
        spyOnDeactivate();

        const { result } = await useCase.grantPermission(context, { ...request, ...grant });

        expect(result.replaced.map((p) => p.id)).toEqual([existing.id]);
        const replacement = auditWrites(createSpy).find((a) => a.action === 'DEACTIVATED')!;
        expect({
          replacedByAssignmentId: replacement.replacedByAssignmentId,
          replacedByRegionId: replacement.replacedByRegionId,
          replacedByOfficeCode: replacement.replacedByOfficeCode,
        }).toEqual({
          replacedByAssignmentId: result.permission.id,
          replacedByRegionId: result.permission.regionId,
          replacedByOfficeCode: result.permission.officeCode,
        });
      });

      test('should finish replacing overlapping permissions after another grant wrote the same permission', async () => {
        spyOnMembers();
        const written = assignmentFor('user-a', MANHATTAN);
        const regionWide = scopedAssignmentFor('user-a', MANHATTAN.regionId);
        spyOnHeld([], [written, regionWide]);
        const { createSpy } = spyOnWrites();
        createSpy.mockResolvedValueOnce(null);
        spyOnDeactivate();

        const { result, created } = await useCase.grantPermission(context, request);

        expect(created).toBe(false);
        expect(result.permission).toEqual(written);
        expect(result.replaced.map((p) => p.id)).toEqual([regionWide.id]);
        expect(auditWrites(createSpy).map((a) => a.action)).toEqual(['DEACTIVATED']);
      });

      test('should keep earlier replacements and clear cached sessions when a later one cannot be deactivated', async () => {
        spyOnMembers();
        const manhattan = assignmentFor('user-a', MANHATTAN);
        const buffalo = assignmentFor('user-a', BUFFALO);
        spyOnHeld([manhattan, buffalo]);
        const { createSpy } = spyOnWrites();
        const deactivateSpy = spyOnDeactivate();
        deactivateSpy
          .mockResolvedValueOnce({
            ...manhattan,
            active: false,
            activeKey: `inactive|${manhattan.id}`,
          })
          .mockRejectedValueOnce(new Error('cosmos unavailable'));
        const invalidateSpy = vi.spyOn(MockMongoRepository.prototype, 'deleteByUserId');

        const error = await getTheThrownError(() =>
          useCase.grantPermission(context, { ...request, ...REGION_2 }),
        );

        expect(error).toEqual(expect.objectContaining({ status: 500 }));
        const audits = auditWrites(createSpy);
        expect(audits.map((a) => a.action)).toEqual(['CREATED', 'DEACTIVATED']);
        expect(audits[1].assignmentId).toEqual(manhattan.id);
        expect(invalidateSpy).toHaveBeenCalledWith('user-a');
      });

      test('should retry the audit of the grant and of each permission it replaces', async () => {
        spyOnMembers();
        const manhattan = assignmentFor('user-a', MANHATTAN);
        spyOnHeld([manhattan]);
        spyOnDeactivate();
        const attempted = new Set<string>();
        const saved: RoleAssignmentAuditEntry[] = [];
        spyOnWrites().createSpy.mockImplementation(async (item) => {
          if (item.documentType !== 'ROLE_ASSIGNMENT_AUDIT') return item;
          if (!attempted.has(item.id)) {
            attempted.add(item.id);
            throw new Error('throttled');
          }
          saved.push(item);
        });
        const errorSpy = vi.spyOn(context.logger, 'error');

        const { result } = await useCase.grantPermission(
          context,
          { ...request, ...REGION_2 },
          AD_MIGRATION_USER_REFERENCE,
          (write) => write().catch(write),
        );

        expect(saved).toEqual([
          expect.objectContaining({ action: 'CREATED', assignmentId: result.permission.id }),
          expect.objectContaining({ action: 'DEACTIVATED', assignmentId: manhattan.id }),
        ]);
        expect(errorSpy).not.toHaveBeenCalled();
      });

      test('should neither list nor audit a permission another grant already replaced', async () => {
        spyOnMembers();
        const manhattan = assignmentFor('user-a', MANHATTAN);
        const buffalo = assignmentFor('user-a', BUFFALO);
        spyOnHeld([manhattan, buffalo]);
        const { createSpy } = spyOnWrites();
        spyOnDeactivate().mockResolvedValueOnce(null);

        const { result, created } = await useCase.grantPermission(context, {
          ...request,
          ...REGION_2,
        });

        expect(created).toBe(true);
        expect(result.replaced.map((p) => p.id)).toEqual([buffalo.id]);
        const audits = auditWrites(createSpy);
        expect(audits.map((a) => [a.action, a.assignmentId])).toEqual([
          ['CREATED', result.permission.id],
          ['DEACTIVATED', buffalo.id],
        ]);
      });

      test('should leave permissions that do not overlap alone', async () => {
        spyOnMembers();
        spyOnHeld([assignmentFor('user-a', BUFFALO), scopedAssignmentFor('user-a', '3')]);
        spyOnWrites();
        const deactivateSpy = spyOnDeactivate();

        const { result, created } = await useCase.grantPermission(context, request);

        expect(created).toBe(true);
        expect(result.replaced).toEqual([]);
        expect(deactivateSpy).not.toHaveBeenCalled();
      });

      const NO_REGION_SCOPE = { regionId: NO_REGION, officeCode: NO_REGION };

      test.each([
        { held: 'one office', permission: () => assignmentFor('user-a', MANHATTAN) },
        { held: 'a whole region', permission: () => scopedAssignmentFor('user-a', '2') },
        { held: 'every region', permission: () => scopedAssignmentFor('user-a', null) },
      ])('should keep a $held permission when granting No Region', async ({ permission }) => {
        spyOnMembers();
        spyOnHeld([permission()]);
        spyOnWrites();
        const deactivateSpy = spyOnDeactivate();

        const { result, created } = await useCase.grantPermission(context, {
          ...request,
          ...NO_REGION_SCOPE,
        });

        expect(created).toBe(true);
        expect(result.replaced).toEqual([]);
        expect(deactivateSpy).not.toHaveBeenCalled();
      });

      test.each([
        { grant: 'one office', scope: {} },
        { grant: 'a whole region', scope: REGION_2 },
        { grant: 'every region', scope: NATIONAL },
      ])('should not replace a No Region permission when granting $grant', async ({ scope }) => {
        spyOnMembers();
        spyOnHeld([assignmentFor('user-a', NO_REGION_SCOPE)]);
        spyOnWrites();
        const deactivateSpy = spyOnDeactivate();

        const { result, created } = await useCase.grantPermission(context, {
          ...request,
          ...scope,
        });

        expect(created).toBe(true);
        expect(result.replaced).toEqual([]);
        expect(deactivateSpy).not.toHaveBeenCalled();
      });

      test('should change nothing when the user already holds the role with No Region', async () => {
        spyOnMembers();
        const held = assignmentFor('user-a', NO_REGION_SCOPE);
        spyOnHeld([assignmentFor('user-a', MANHATTAN), held]);
        const { createSpy, traceSpy } = spyOnWrites();
        const deactivateSpy = spyOnDeactivate();

        const outcome = await useCase.grantPermission(context, { ...request, ...NO_REGION_SCOPE });

        expect(outcome).toEqual({ result: { permission: held, replaced: [] }, created: false });
        expect(createSpy).not.toHaveBeenCalled();
        expect(traceSpy).not.toHaveBeenCalled();
        expect(deactivateSpy).not.toHaveBeenCalled();
      });

      test('should finish replacing overlapping permissions when the grant already exists', async () => {
        spyOnMembers();
        const regionWide = scopedAssignmentFor('user-a', MANHATTAN.regionId);
        const manhattan = assignmentFor('user-a', MANHATTAN);
        spyOnHeld([regionWide, manhattan]);
        const { createSpy } = spyOnWrites();
        const deactivateSpy = spyOnDeactivate();
        const invalidateSpy = vi.spyOn(MockMongoRepository.prototype, 'deleteByUserId');

        const { result, created } = await useCase.grantPermission(context, {
          ...request,
          ...REGION_2,
        });

        expect(created).toBe(false);
        expect(result.permission).toEqual(regionWide);
        expect(result.replaced.map((p) => p.id)).toEqual([manhattan.id]);
        expect(deactivateSpy).toHaveBeenCalledTimes(1);
        expect(auditWrites(createSpy).map((a) => a.action)).toEqual(['DEACTIVATED']);
        expect(invalidateSpy).toHaveBeenCalledWith('user-a');
      });

      test('should keep the grant, log both assignments and fail when a replaced permission cannot be deactivated', async () => {
        spyOnMembers();
        const manhattan = assignmentFor('user-a', MANHATTAN);
        spyOnHeld([manhattan]);
        const { createSpy } = spyOnWrites();
        spyOnDeactivate().mockRejectedValue(new Error('cosmos unavailable'));
        const errorSpy = vi.spyOn(context.logger, 'error');

        const error = await getTheThrownError(() =>
          useCase.grantPermission(context, { ...request, ...REGION_2 }),
        );

        const granted = createSpy.mock.calls[0][0] as UserRoleAssignment;
        expect(granted).toEqual(
          expect.objectContaining({ regionId: MANHATTAN.regionId, officeCode: null }),
        );
        expect(error).toEqual(
          expect.objectContaining({
            status: 500,
            message: 'Unable to replace an existing permission.',
          }),
        );
        expect(errorSpy).toHaveBeenCalledWith(
          'USER-ACCESS-USE-CASE',
          expect.stringContaining('ROLE_ASSIGNMENT_DEACTIVATION failed'),
          { grantedAssignmentId: granted.id, replacedAssignmentId: manhattan.id },
        );
        expect(auditWrites(createSpy).map((a) => a.action)).toEqual(['CREATED']);
      });
    });
  });

  describe('removePermission', () => {
    const held: UserRoleAssignment = {
      ...assignmentFor('user-a', MANHATTAN),
      userName: 'Alice Adams',
    };
    const request: PermissionRemovalRequest = { userId: 'user-a', permissionId: held.id };
    const deactivated: UserRoleAssignment = {
      ...held,
      active: false,
      activeKey: `inactive|${held.id}`,
    };

    function spyOnRemoval(removed: UserRoleAssignment | null = deactivated) {
      return {
        deactivateSpy: vi
          .spyOn(MockMongoRepository.prototype, 'deactivate')
          .mockResolvedValue(removed),
        createSpy: vi.spyOn(MockMongoRepository.prototype, 'create').mockResolvedValue(undefined),
        invalidateSpy: vi
          .spyOn(MockMongoRepository.prototype, 'deleteByUserId')
          .mockResolvedValue(undefined),
      };
    }

    test('should deactivate the permission with that id and audit it as removed by the Super User', async () => {
      const { deactivateSpy, createSpy } = spyOnRemoval();
      const performer = getCamsUserReference(context.session.user);

      await useCase.removePermission(context, request);

      const expectedAudit: RoleAssignmentAuditEntry = {
        documentType: 'ROLE_ASSIGNMENT_AUDIT',
        id: expect.any(String),
        assignmentId: held.id,
        action: 'DEACTIVATED',
        userId: 'user-a',
        userName: 'Alice Adams',
        role: CamsRole.TrialAttorney,
        regionId: MANHATTAN.regionId,
        officeCode: MANHATTAN.officeCode,
        performedBy: performer.id,
        performedByName: performer.name,
        performedAt: expect.any(String),
        previousState: {
          role: CamsRole.TrialAttorney,
          regionId: MANHATTAN.regionId,
          officeCode: MANHATTAN.officeCode,
          active: true,
        },
        newState: {
          role: CamsRole.TrialAttorney,
          regionId: MANHATTAN.regionId,
          officeCode: MANHATTAN.officeCode,
          active: false,
        },
        replacedByAssignmentId: null,
      };
      expect(deactivateSpy).toHaveBeenCalledWith({ userId: 'user-a', id: held.id });
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(createSpy).toHaveBeenCalledWith(expectedAudit);
    });

    test("should clear the user's cached sessions so the removal applies without signing in again", async () => {
      const { invalidateSpy } = spyOnRemoval();

      await useCase.removePermission(context, request);

      expect(invalidateSpy).toHaveBeenCalledWith('user-a');
    });

    test('should keep the removal and log the failure when clearing cached sessions fails', async () => {
      const { deactivateSpy, createSpy, invalidateSpy } = spyOnRemoval();
      invalidateSpy.mockRejectedValue(new Error('session cache down'));
      const errorSpy = vi.spyOn(context.logger, 'error');

      await expect(useCase.removePermission(context, request)).resolves.toBeUndefined();

      expect(deactivateSpy).toHaveBeenCalled();
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining('session cache down'),
        { userId: 'user-a' },
      );
    });

    test('should change nothing when the permission is no longer active, or is not that user’s', async () => {
      const { createSpy, invalidateSpy } = spyOnRemoval(null);

      await expect(useCase.removePermission(context, request)).resolves.toBeUndefined();

      expect(createSpy).not.toHaveBeenCalled();
      expect(invalidateSpy).not.toHaveBeenCalled();
    });

    test('should remove a permission for an office that no longer exists, without reading the office list', async () => {
      const officesSpy = vi.spyOn(MockOfficesGateway.prototype, 'getOffices');
      const retired = { ...deactivated, regionId: '99', officeCode: 'RETIRED_OFFICE' };
      const { createSpy } = spyOnRemoval(retired);

      await useCase.removePermission(context, request);

      expect(officesSpy).not.toHaveBeenCalled();
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DEACTIVATED',
          regionId: '99',
          officeCode: 'RETIRED_OFFICE',
          previousState: expect.objectContaining({ officeCode: 'RETIRED_OFFICE', active: true }),
        }),
      );
    });

    test.each([
      { name: 'a blank user', change: { userId: ' ' } },
      { name: 'a blank permission', change: { permissionId: '' } },
      { name: 'a missing permission', change: { permissionId: undefined } },
    ])('should reject a removal with $name and change nothing', async ({ change }) => {
      const { deactivateSpy } = spyOnRemoval();

      const error = await getTheThrownError(() =>
        useCase.removePermission(context, { ...request, ...change } as PermissionRemovalRequest),
      );

      expect(error).toEqual(expect.objectContaining({ status: 400 }));
      expect(deactivateSpy).not.toHaveBeenCalled();
    });

    test('should refuse a Super User’s removal of their own Super User permission and change nothing', async () => {
      const selfId = context.session.user.id;
      const ownSuperUser: UserRoleAssignment = {
        ...held,
        userId: selfId,
        role: CamsRole.SuperUser,
        regionId: null,
        officeCode: null,
        activeKey: 'SuperUser',
      };
      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findByIds')
        .mockResolvedValue([ownSuperUser]);
      const { deactivateSpy, createSpy } = spyOnRemoval();

      const error = await getTheThrownError(() =>
        useCase.removePermission(context, { userId: selfId, permissionId: ownSuperUser.id }),
      );

      expect(error).toEqual(
        expect.objectContaining({
          status: 400,
          message: 'You cannot remove your own Super User permission.',
        }),
      );
      expect(findSpy).toHaveBeenCalledWith([{ userId: selfId, id: ownSuperUser.id }]);
      expect(deactivateSpy).not.toHaveBeenCalled();
      expect(createSpy).not.toHaveBeenCalled();
    });

    test.each([
      { case: 'is not theirs or does not exist', found: [] },
      {
        case: 'is their own Super User permission, already removed',
        found: [
          {
            ...held,
            role: CamsRole.SuperUser,
            regionId: null,
            officeCode: null,
            active: false,
            activeKey: `inactive|${held.id}`,
          },
        ],
      },
    ])(
      'should change nothing when a Super User removes a permission of theirs that $case',
      async ({ found }) => {
        const selfId = context.session.user.id;
        vi.spyOn(MockMongoRepository.prototype, 'findByIds').mockResolvedValue(
          found.map((permission) => ({ ...permission, userId: selfId })),
        );
        const { createSpy, invalidateSpy } = spyOnRemoval(null);

        await useCase.removePermission(context, { userId: selfId, permissionId: held.id });

        expect(createSpy).not.toHaveBeenCalled();
        expect(invalidateSpy).not.toHaveBeenCalled();
      },
    );

    test('should let a Super User remove one of their own other permissions', async () => {
      const selfId = context.session.user.id;
      const ownHeld: UserRoleAssignment = { ...held, userId: selfId };
      const findSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findByIds')
        .mockResolvedValue([ownHeld]);
      const { deactivateSpy, createSpy, invalidateSpy } = spyOnRemoval({
        ...deactivated,
        userId: selfId,
      });

      await useCase.removePermission(context, { userId: selfId, permissionId: ownHeld.id });

      expect(findSpy).toHaveBeenCalledWith([{ userId: selfId, id: ownHeld.id }]);
      expect(deactivateSpy).toHaveBeenCalledWith({ userId: selfId, id: ownHeld.id });
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DEACTIVATED', userId: selfId }),
      );
      expect(invalidateSpy).toHaveBeenCalledWith(selfId);
    });

    describe('with a systemPerformer, as the AD offboarding dataflow', () => {
      // A dataflow has no signed-in session.
      const dataflowContext = () => ({ ...context, session: undefined }) as ApplicationContext;

      test('should name the performer on the audit, with no signed-in session', async () => {
        const { createSpy } = spyOnRemoval();

        await useCase.removePermission(dataflowContext(), request, AD_OFFBOARDING_USER_REFERENCE);

        expect(createSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            performedBy: 'SYSTEM_AD_SYNC',
            performedByName: 'System — Left AD group',
          }),
        );
      });

      test('should not apply the self-removal guard, even when the request’s userId would match', async () => {
        const { deactivateSpy } = spyOnRemoval();

        await expect(
          useCase.removePermission(dataflowContext(), request, AD_OFFBOARDING_USER_REFERENCE),
        ).resolves.toBeUndefined();

        expect(deactivateSpy).toHaveBeenCalledWith({ userId: 'user-a', id: held.id });
      });
    });

    describe('a Super User permission', () => {
      const superUser: UserRoleAssignment = {
        ...held,
        id: 'super-user-a',
        role: CamsRole.SuperUser,
        regionId: null,
        officeCode: null,
        activeKey: 'SuperUser',
      };
      const removedSuperUser: UserRoleAssignment = {
        ...superUser,
        active: false,
        activeKey: `inactive|${superUser.id}`,
      };
      const superUserRequest = { userId: 'user-a', permissionId: superUser.id };

      function spyOnSuperUsersLeft(count: number) {
        return {
          countSpy: vi
            .spyOn(MockMongoRepository.prototype, 'countActiveByRole')
            .mockResolvedValue(count),
          reactivateSpy: vi
            .spyOn(MockMongoRepository.prototype, 'reactivate')
            .mockResolvedValue(superUser),
        };
      }

      test('should remove it while another Super User remains', async () => {
        const { createSpy, invalidateSpy } = spyOnRemoval(removedSuperUser);
        const { countSpy, reactivateSpy } = spyOnSuperUsersLeft(1);

        await useCase.removePermission(context, superUserRequest);

        expect(countSpy).toHaveBeenCalledWith(CamsRole.SuperUser);
        expect(reactivateSpy).not.toHaveBeenCalled();
        expect(createSpy).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'DEACTIVATED', assignmentId: superUser.id }),
        );
        expect(invalidateSpy).toHaveBeenCalledWith('user-a');
      });

      test('should restore it and refuse the removal when no other Super User remains', async () => {
        const { createSpy, invalidateSpy } = spyOnRemoval(removedSuperUser);
        const { reactivateSpy } = spyOnSuperUsersLeft(0);

        const error = await getTheThrownError(() =>
          useCase.removePermission(context, superUserRequest),
        );

        expect(error).toEqual(
          expect.objectContaining({
            status: 400,
            message: 'CAMS must keep at least one Super User.',
          }),
        );
        expect(reactivateSpy).toHaveBeenCalledWith(removedSuperUser);
        expect(createSpy).not.toHaveBeenCalled();
        expect(invalidateSpy).not.toHaveBeenCalled();
      });

      test('should restore it and refuse a system-attributed removal when no other Super User remains', async () => {
        const dataflowContext = { ...context, session: undefined } as ApplicationContext;
        const { createSpy, invalidateSpy } = spyOnRemoval(removedSuperUser);
        const { reactivateSpy } = spyOnSuperUsersLeft(0);

        const error = await getTheThrownError(() =>
          useCase.removePermission(
            dataflowContext,
            superUserRequest,
            AD_OFFBOARDING_USER_REFERENCE,
          ),
        );

        expect(error).toEqual(
          expect.objectContaining({
            status: 400,
            message: 'CAMS must keep at least one Super User.',
          }),
        );
        expect(reactivateSpy).toHaveBeenCalledWith(removedSuperUser);
        expect(createSpy).not.toHaveBeenCalled();
        expect(invalidateSpy).not.toHaveBeenCalled();
      });

      test('should restore it and fail when the remaining Super Users cannot be counted', async () => {
        const { createSpy, invalidateSpy } = spyOnRemoval(removedSuperUser);
        const { countSpy, reactivateSpy } = spyOnSuperUsersLeft(0);
        countSpy.mockRejectedValue(new Error('cosmos unavailable'));

        const error = await getTheThrownError(() =>
          useCase.removePermission(context, superUserRequest),
        );

        expect(error.message).toEqual('cosmos unavailable');
        expect(reactivateSpy).toHaveBeenCalledWith(removedSuperUser);
        expect(createSpy).not.toHaveBeenCalled();
        expect(invalidateSpy).not.toHaveBeenCalled();
      });

      test('should log the permission to restore by hand and fail when restoring it fails', async () => {
        const { createSpy } = spyOnRemoval(removedSuperUser);
        const { reactivateSpy } = spyOnSuperUsersLeft(0);
        reactivateSpy.mockRejectedValue(new Error('cosmos unavailable'));
        const errorSpy = vi.spyOn(context.logger, 'error');

        const error = await getTheThrownError(() =>
          useCase.removePermission(context, superUserRequest),
        );

        expect(error.message).toEqual('cosmos unavailable');
        expect(errorSpy).toHaveBeenCalledWith(
          'USER-ACCESS-USE-CASE',
          expect.stringContaining('SUPER_USER_RESTORE failed'),
          { userId: 'user-a', assignmentId: superUser.id },
        );
        expect(createSpy).not.toHaveBeenCalled();
      });

      test('should fail with the restore error and log the permission to restore when both the count and the restore fail', async () => {
        const { createSpy } = spyOnRemoval(removedSuperUser);
        const { countSpy, reactivateSpy } = spyOnSuperUsersLeft(0);
        countSpy.mockRejectedValue(new Error('count failed'));
        reactivateSpy.mockRejectedValue(new Error('restore failed'));
        const errorSpy = vi.spyOn(context.logger, 'error');

        const error = await getTheThrownError(() =>
          useCase.removePermission(context, superUserRequest),
        );

        expect(error.message).toEqual('restore failed');
        expect(errorSpy).toHaveBeenCalledWith(
          'USER-ACCESS-USE-CASE',
          expect.stringContaining('SUPER_USER_RESTORE failed'),
          { userId: 'user-a', assignmentId: superUser.id },
        );
        expect(createSpy).not.toHaveBeenCalled();
      });

      test('should warn and still refuse when the permission was already active again', async () => {
        spyOnRemoval(removedSuperUser);
        const { reactivateSpy } = spyOnSuperUsersLeft(0);
        reactivateSpy.mockResolvedValue(null);
        const warnSpy = vi.spyOn(context.logger, 'warn');

        const error = await getTheThrownError(() =>
          useCase.removePermission(context, superUserRequest),
        );

        expect(error).toEqual(
          expect.objectContaining({
            status: 400,
            message: 'CAMS must keep at least one Super User.',
          }),
        );
        expect(warnSpy).toHaveBeenCalledWith(
          'USER-ACCESS-USE-CASE',
          expect.stringContaining('SUPER_USER_RESTORE'),
          { userId: 'user-a', assignmentId: superUser.id },
        );
      });
    });

    test('should remove a permission from a user who is no longer a CAMS user', async () => {
      spyOnMembers([]);
      const { deactivateSpy } = spyOnRemoval();

      await useCase.removePermission(context, request);

      expect(deactivateSpy).toHaveBeenCalledWith({ userId: 'user-a', id: held.id });
    });

    test('should send the removal to Log Analytics', async () => {
      spyOnRemoval();
      const traceSpy = vi.spyOn(context.observability, 'completeTrace');

      await useCase.removePermission(context, request);

      expect(traceSpy).toHaveBeenCalledWith(
        expect.anything(),
        'RoleAssignmentAudit',
        expect.objectContaining({
          success: true,
          properties: expect.objectContaining({
            action: 'DEACTIVATED',
            assignmentId: held.id,
            replacedByAssignmentId: '',
          }),
        }),
        undefined,
        expect.anything(),
      );
    });

    test('should keep the removal and log the audit record minus real names when the audit write fails', async () => {
      const { createSpy, invalidateSpy } = spyOnRemoval();
      createSpy.mockRejectedValue(new Error('audit store down'));
      const errorSpy = vi.spyOn(context.logger, 'error');

      await expect(useCase.removePermission(context, request)).resolves.toBeUndefined();

      expectAuditFailureLoggedWithoutNames(errorSpy, createSpy.mock.calls[0][0]);
      expect(invalidateSpy).toHaveBeenCalledWith('user-a');
    });
  });

  describe('offboardAdLeavers', () => {
    test('refuses to run when "USTP Cams Users" has no members, rather than treat every holder as departed', async () => {
      spyOnMembers([]);
      const findByRolesSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles');
      const removeSpy = vi.spyOn(useCase, 'removePermission');

      const error = await getTheThrownError(() => useCase.offboardAdLeavers(context));

      expect(error).toEqual(
        expect.objectContaining({
          message: expect.stringContaining('has no members'),
        }),
      );
      expect(findByRolesSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
    });

    test('removes a departed user’s single active permission', async () => {
      const departed = assignmentFor('user-d1', MANHATTAN);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([departed]);
      const findByUserIdsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findActiveByUserIds')
        .mockResolvedValue([departed]);
      const removeSpy = vi.spyOn(useCase, 'removePermission').mockResolvedValue(undefined);

      const summary = await useCase.offboardAdLeavers(context);

      expect(findByUserIdsSpy).toHaveBeenCalledWith(['user-d1']);
      expect(removeSpy).toHaveBeenCalledWith(
        context,
        { userId: 'user-d1', permissionId: departed.id },
        AD_OFFBOARDING_USER_REFERENCE,
        expect.any(Function),
      );
      expect(summary).toEqual({
        departedUserIds: ['user-d1'],
        permissionsRemoved: 1,
        superUsersKept: 0,
        permissionsFailed: 0,
      });
    });

    test('removes every active permission a departed user holds, across roles and offices', async () => {
      const regional = scopedAssignmentFor('user-d2', '02', CamsRole.TrialAttorney);
      const superUser = scopedAssignmentFor('user-d2', null, CamsRole.SuperUser);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([regional]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([
        regional,
        superUser,
      ]);
      const removeSpy = vi.spyOn(useCase, 'removePermission').mockResolvedValue(undefined);

      const summary = await useCase.offboardAdLeavers(context);

      expect(removeSpy).toHaveBeenCalledTimes(2);
      expect(removeSpy).toHaveBeenNthCalledWith(
        1,
        context,
        { userId: 'user-d2', permissionId: regional.id },
        AD_OFFBOARDING_USER_REFERENCE,
        expect.any(Function),
      );
      expect(removeSpy).toHaveBeenNthCalledWith(
        2,
        context,
        { userId: 'user-d2', permissionId: superUser.id },
        AD_OFFBOARDING_USER_REFERENCE,
        expect.any(Function),
      );
      expect(summary).toEqual({
        departedUserIds: ['user-d2'],
        permissionsRemoved: 2,
        superUsersKept: 0,
        permissionsFailed: 0,
      });
    });

    test('removes only the departed user’s permission when a current member also holds one', async () => {
      const currentMemberHeld = assignmentFor('user-a', MANHATTAN);
      const departed = assignmentFor('user-d1', BUFFALO);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([
        currentMemberHeld,
        departed,
      ]);
      const findByUserIdsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findActiveByUserIds')
        .mockResolvedValue([departed]);
      const removeSpy = vi.spyOn(useCase, 'removePermission').mockResolvedValue(undefined);

      const summary = await useCase.offboardAdLeavers(context);

      expect(findByUserIdsSpy).toHaveBeenCalledWith(['user-d1']);
      expect(removeSpy).toHaveBeenCalledTimes(1);
      expect(removeSpy).toHaveBeenCalledWith(
        context,
        { userId: 'user-d1', permissionId: departed.id },
        AD_OFFBOARDING_USER_REFERENCE,
        expect.any(Function),
      );
      expect(summary).toEqual({
        departedUserIds: ['user-d1'],
        permissionsRemoved: 1,
        superUsersKept: 0,
        permissionsFailed: 0,
      });
    });

    test.each([
      {
        scenario: 'a current member holds the only active permission',
        holdings: () => [assignmentFor('user-a', MANHATTAN)],
      },
      {
        scenario: 'nobody holds an active permission',
        holdings: () => [],
      },
    ])('reports no departures when $scenario', async ({ holdings }) => {
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue(holdings());
      const findByUserIdsSpy = vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds');
      const removeSpy = vi.spyOn(useCase, 'removePermission');

      const summary = await useCase.offboardAdLeavers(context);

      expect(findByUserIdsSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
      expect(summary).toEqual({
        departedUserIds: [],
        permissionsRemoved: 0,
        superUsersKept: 0,
        permissionsFailed: 0,
      });
    });

    test('logs one user’s removal failure and still processes and counts the rest', async () => {
      const d1 = assignmentFor('user-d1', MANHATTAN);
      const d2 = assignmentFor('user-d3', BUFFALO);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([d1, d2]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([d1, d2]);
      const removeSpy = vi
        .spyOn(useCase, 'removePermission')
        .mockRejectedValueOnce(new Error('cosmos unavailable'))
        .mockResolvedValueOnce(undefined);
      const errorSpy = vi.spyOn(context.logger, 'error');

      const summary = await useCase.offboardAdLeavers(context);

      expect(removeSpy).toHaveBeenCalledTimes(2);
      expect(removeSpy).toHaveBeenNthCalledWith(
        2,
        context,
        { userId: 'user-d3', permissionId: d2.id },
        AD_OFFBOARDING_USER_REFERENCE,
        expect.any(Function),
      );
      expect(errorSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        expect.stringContaining('cosmos unavailable'),
        expect.objectContaining({ userId: 'user-d1', permissionId: d1.id }),
      );
      expect(summary).toEqual({
        departedUserIds: ['user-d1', 'user-d3'],
        permissionsRemoved: 1,
        superUsersKept: 0,
        permissionsFailed: 1,
      });
    });

    test('logs an informational summary of departures and removals', async () => {
      const departed = assignmentFor('user-d1', MANHATTAN);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([departed]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([departed]);
      vi.spyOn(useCase, 'removePermission').mockResolvedValue(undefined);
      const infoSpy = vi.spyOn(context.logger, 'info');

      await useCase.offboardAdLeavers(context);

      expect(infoSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        'AD offboarding: 1 user(s) departed, 1 permission(s) removed, 0 Super User permission(s) kept, 0 permission(s) failed.',
      );
    });

    test('keeps the sole Super User’s permission, removes their other permission, and counts the two separately', async () => {
      const other = assignmentFor('user-d1', MANHATTAN);
      const superUser = scopedAssignmentFor('user-d1', null, CamsRole.SuperUser);
      const deactivatedOther = { ...other, active: false, activeKey: `inactive|${other.id}` };
      const deactivatedSuperUser = {
        ...superUser,
        active: false,
        activeKey: `inactive|${superUser.id}`,
      };
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([
        other,
        superUser,
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([
        other,
        superUser,
      ]);
      vi.spyOn(MockMongoRepository.prototype, 'deactivate').mockImplementation(
        async ({ id }: { id: string }) =>
          id === other.id ? deactivatedOther : deactivatedSuperUser,
      );
      vi.spyOn(MockMongoRepository.prototype, 'create').mockResolvedValue(undefined);
      vi.spyOn(MockMongoRepository.prototype, 'deleteByUserId').mockResolvedValue(undefined);
      vi.spyOn(MockMongoRepository.prototype, 'countActiveByRole').mockResolvedValue(0);
      vi.spyOn(MockMongoRepository.prototype, 'reactivate').mockResolvedValue(superUser);
      const warnSpy = vi.spyOn(context.logger, 'warn');
      const errorSpy = vi.spyOn(context.logger, 'error');

      const summary = await useCase.offboardAdLeavers(context);

      expect(summary).toEqual({
        departedUserIds: ['user-d1'],
        permissionsRemoved: 1,
        superUsersKept: 1,
        permissionsFailed: 0,
      });
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        'AD_OFFBOARDING_REMOVAL kept the Super User permission: user-d1 is the sole remaining Super User and has left USTP Cams Users; provision another Super User.',
        expect.objectContaining({ userId: 'user-d1', permissionId: superUser.id }),
      );
    });

    test('still logs a genuine removal failure at error level and does not count it as a kept Super User', async () => {
      const departed = assignmentFor('user-d1', MANHATTAN);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([departed]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([departed]);
      vi.spyOn(useCase, 'removePermission').mockRejectedValue(new Error('cosmos unavailable'));
      const errorSpy = vi.spyOn(context.logger, 'error');

      const summary = await useCase.offboardAdLeavers(context);

      expect(errorSpy).toHaveBeenCalledWith(
        'USER-ACCESS-USE-CASE',
        expect.stringContaining('AD_OFFBOARDING_REMOVAL failed: cosmos unavailable'),
        expect.objectContaining({ userId: 'user-d1', permissionId: departed.id }),
      );
      expect(summary).toEqual({
        departedUserIds: ['user-d1'],
        permissionsRemoved: 0,
        superUsersKept: 0,
        permissionsFailed: 1,
      });
    });

    test('retries a rate-limited read of active permissions in place', async () => {
      vi.useFakeTimers();
      const departed = assignmentFor('user-d1', MANHATTAN);
      spyOnMembers();
      const rolesSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findActiveByRoles')
        .mockRejectedValueOnce(new TooManyRequestsError('TEST'))
        .mockResolvedValueOnce([departed]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([departed]);
      vi.spyOn(useCase, 'removePermission').mockResolvedValue(undefined);

      const resultPromise = useCase.offboardAdLeavers(context);
      await vi.advanceTimersByTimeAsync(60_000);
      const summary = await resultPromise;

      expect(rolesSpy).toHaveBeenCalledTimes(2);
      expect(summary.permissionsRemoved).toBe(1);
    });

    test('retries a rate-limited read of departed users’ permissions in place', async () => {
      vi.useFakeTimers();
      const departed = assignmentFor('user-d1', MANHATTAN);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([departed]);
      const assignmentsSpy = vi
        .spyOn(MockMongoRepository.prototype, 'findActiveByUserIds')
        .mockRejectedValueOnce(new TooManyRequestsError('TEST'))
        .mockResolvedValueOnce([departed]);
      vi.spyOn(useCase, 'removePermission').mockResolvedValue(undefined);

      const resultPromise = useCase.offboardAdLeavers(context);
      await vi.advanceTimersByTimeAsync(60_000);
      const summary = await resultPromise;

      expect(assignmentsSpy).toHaveBeenCalledTimes(2);
      expect(summary.permissionsRemoved).toBe(1);
    });

    test('retries a rate-limited removal in place', async () => {
      vi.useFakeTimers();
      const departed = assignmentFor('user-d1', MANHATTAN);
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([departed]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([departed]);
      const removeSpy = vi
        .spyOn(useCase, 'removePermission')
        .mockRejectedValueOnce(new TooManyRequestsError('TEST'))
        .mockResolvedValueOnce(undefined);

      const resultPromise = useCase.offboardAdLeavers(context);
      await vi.advanceTimersByTimeAsync(60_000);
      const summary = await resultPromise;

      expect(removeSpy).toHaveBeenCalledTimes(2);
      expect(summary.permissionsRemoved).toBe(1);
    });

    test('retries a rate-limited audit write in place, so the permission is still removed', async () => {
      vi.useFakeTimers();
      const departed = assignmentFor('user-d1', MANHATTAN);
      const deactivated = { ...departed, active: false, activeKey: `inactive|${departed.id}` };
      spyOnMembers();
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByRoles').mockResolvedValue([departed]);
      vi.spyOn(MockMongoRepository.prototype, 'findActiveByUserIds').mockResolvedValue([departed]);
      vi.spyOn(MockMongoRepository.prototype, 'deactivate').mockResolvedValue(deactivated);
      const createSpy = vi
        .spyOn(MockMongoRepository.prototype, 'create')
        .mockRejectedValueOnce(new TooManyRequestsError('TEST'))
        .mockResolvedValueOnce(undefined);

      const resultPromise = useCase.offboardAdLeavers(context);
      await vi.advanceTimersByTimeAsync(60_000);
      const summary = await resultPromise;

      expect(createSpy).toHaveBeenCalledTimes(2);
      expect(summary).toEqual({
        departedUserIds: ['user-d1'],
        permissionsRemoved: 1,
        superUsersKept: 0,
        permissionsFailed: 0,
      });
    });
  });

  describe('getPermissionChanges', () => {
    const performer = { performedBy: 'super-1', performedByName: 'Maria Garcia' };
    const manhattan = {
      role: CamsRole.TrialAttorney,
      regionId: MANHATTAN.regionId,
      officeCode: MANHATTAN.officeCode,
    };
    const allOfRegion2 = {
      role: CamsRole.TrialAttorney,
      regionId: MANHATTAN.regionId,
      officeCode: null,
    };

    function audit(
      id: string,
      action: 'CREATED' | 'DEACTIVATED',
      performedAt: string,
      states: Pick<RoleAssignmentAuditEntry, 'previousState' | 'newState'> & ReplacementLink,
    ): RoleAssignmentAuditEntry {
      const scope = states.newState;
      return {
        documentType: 'ROLE_ASSIGNMENT_AUDIT',
        id,
        assignmentId: `assignment-${id}`,
        action,
        userId: 'user-a',
        userName: 'Sarah Williams',
        role: scope.role,
        regionId: scope.regionId,
        officeCode: scope.officeCode,
        ...performer,
        performedAt,
        ...states,
      };
    }

    const granted = audit('a1', 'CREATED', '2026-11-02T10:00:00.000Z', {
      previousState: null,
      newState: { ...manhattan, active: true },
      replacedByAssignmentId: null,
    });
    const replacement = audit('a2', 'DEACTIVATED', '2026-11-20T10:00:00.000Z', {
      previousState: { ...manhattan, active: true },
      newState: { ...manhattan, active: false },
      replacedByAssignmentId: 'replacing-1',
      replacedByRegionId: allOfRegion2.regionId,
      replacedByOfficeCode: allOfRegion2.officeCode,
    });
    const removed = audit('a3', 'DEACTIVATED', '2026-11-25T10:00:00.000Z', {
      previousState: { ...allOfRegion2, active: true },
      newState: { ...allOfRegion2, active: false },
      replacedByAssignmentId: null,
    });

    function spyOnAudits(data: RoleAssignmentAuditEntry[], total = data.length) {
      return vi
        .spyOn(MockMongoRepository.prototype, 'search')
        .mockResolvedValue({ metadata: { total }, data });
    }

    // CAMS-941 Slice 4: the name matches CAMS users as the CAMS Users list does (any part of the
    // name, ignoring case), then the audit search keeps only those users' changes.
    test('should search only the changes of every CAMS user whose name matches, ignoring case', async () => {
      // "Alice Adams" and "Alicia Diaz" match "ALI"; "Charlie Carter" has "li" but not "ali".
      // "Eve Evans" matches only by email, so a search on email would return three ids.
      spyOnMembers([
        ...members,
        { id: 'user-d', name: 'Alicia Diaz', email: 'alicia@example.com' },
        { id: 'user-e', name: 'Eve Evans', email: 'ali.e@example.com' },
      ]);
      const searchSpy = spyOnAudits([]);

      await useCase.getPermissionChanges(context, {
        limit: 20,
        offset: 0,
        name: 'ALI',
      });

      // The audit search treats userIds as a set, so their order doesn't matter.
      const [search] = searchSpy.mock.calls[0];
      expect(search).toEqual({ limit: 20, offset: 0, userIds: expect.any(Array) });
      expect(search.userIds).toHaveLength(2);
      expect(search.userIds).toEqual(expect.arrayContaining(['user-a', 'user-d']));
    });

    // CAMS-941 Slice 5: the use case passes the Region and Offices selections to the audit search
    // as scopes are stored (ALL_SCOPE as null); the search applies them (and ANDs them with
    // userIds; see its repository tests).
    test.each([
      { name: 'alice', userIds: ['user-a'], oktaReads: 1 },
      { name: undefined, userIds: undefined, oktaReads: 0 },
    ])(
      'should pass the selected scopes to the audit search, with name $name',
      async ({ name, userIds, oktaReads }) => {
        const groupSpy = spyOnMembers();
        const searchSpy = spyOnAudits([]);
        const scopes = [
          { regionId: 'all', officeCode: 'all' },
          { regionId: MANHATTAN.regionId, officeCode: 'all' },
          { regionId: '18', officeCode: 'USTP_CAMS_Region_18_Office_Seattle' },
        ];

        await useCase.getPermissionChanges(context, { limit: 20, offset: 0, name, scopes });

        expect(searchSpy).toHaveBeenCalledWith({
          limit: 20,
          offset: 0,
          userIds,
          scopes: [
            { regionId: null, officeCode: null },
            { regionId: MANHATTAN.regionId, officeCode: null },
            { regionId: '18', officeCode: 'USTP_CAMS_Region_18_Office_Seattle' },
          ],
        });
        // Without a name, Okta is never read.
        expect(groupSpy).toHaveBeenCalledTimes(oktaReads);
      },
    );

    test('should fail without searching when the CAMS users cannot be read for a name', async () => {
      vi.spyOn(MockUserGroupGateway.prototype, 'getUserGroupWithUsers').mockRejectedValue(
        new Error('Okta unavailable'),
      );
      const searchSpy = spyOnAudits([]);

      await expect(
        useCase.getPermissionChanges(context, { limit: 20, offset: 0, name: 'ALI' }),
      ).rejects.toThrow('Okta unavailable');
      expect(searchSpy).not.toHaveBeenCalled();
    });

    test('should search no users, not every user, when the name matches no CAMS user', async () => {
      spyOnMembers();
      const searchSpy = spyOnAudits([]);

      const result = await useCase.getPermissionChanges(context, {
        limit: 20,
        offset: 0,
        name: 'zz',
      });

      expect(searchSpy).toHaveBeenCalledWith({ limit: 20, offset: 0, userIds: [] });
      expect(result).toEqual({ data: [], totalCount: 0 });
    });

    test('should return the page of changes as the audit search orders it, with the total', async () => {
      // Without a name, Change History never reads the CAMS users from Okta.
      const groupSpy = spyOnMembers();
      const searchSpy = spyOnAudits([removed, granted], 41);

      const result = await useCase.getPermissionChanges(context, { limit: 20, offset: 20 });

      expect(groupSpy).not.toHaveBeenCalled();
      expect(searchSpy).toHaveBeenCalledWith({ limit: 20, offset: 20 });
      expect(result).toEqual({
        totalCount: 41,
        data: [
          {
            auditId: 'a3',
            assignmentId: 'assignment-a3',
            userId: 'user-a',
            userName: 'Sarah Williams',
            ...performer,
            performedAt: '2026-11-25T10:00:00.000Z',
            kind: 'removed',
            previous: allOfRegion2,
            next: null,
          },
          {
            auditId: 'a1',
            assignmentId: 'assignment-a1',
            userId: 'user-a',
            userName: 'Sarah Williams',
            ...performer,
            performedAt: '2026-11-02T10:00:00.000Z',
            kind: 'granted',
            previous: null,
            next: manhattan,
          },
        ],
      });
    });

    test('should show a replacement as the replacing scope it recorded', async () => {
      spyOnAudits([replacement]);

      const { data } = await useCase.getPermissionChanges(context, { limit: 20, offset: 0 });

      expect(data).toEqual([
        expect.objectContaining({ kind: 'replaced', previous: manhattan, next: allOfRegion2 }),
      ]);
    });

    test('should accept a limit of 100', async () => {
      const searchSpy = spyOnAudits([]);

      await useCase.getPermissionChanges(context, { limit: 100, offset: 0 });

      expect(searchSpy).toHaveBeenCalledWith({ limit: 100, offset: 0 });
    });

    test.each([
      { name: 'a negative offset', paging: { limit: 20, offset: -1 } },
      { name: 'a zero limit', paging: { limit: 0, offset: 0 } },
      { name: 'a fractional limit', paging: { limit: 1.5, offset: 0 } },
      { name: 'a fractional offset', paging: { limit: 20, offset: 1.5 } },
      { name: 'a limit over 100', paging: { limit: 101, offset: 0 } },
      { name: 'a limit that is not a number', paging: { limit: NaN, offset: 0 } },
    ])('should reject $name without reading the history', async ({ paging }) => {
      const searchSpy = spyOnAudits([]);

      const error = await getTheThrownError(() => useCase.getPermissionChanges(context, paging));

      expect(error).toEqual(expect.objectContaining({ status: 400 }));
      expect(searchSpy).not.toHaveBeenCalled();
    });
  });

  describe("with the DATABASE_MOCK repository's in-memory data", () => {
    test('should list every grant, replacement and removal newest first, showing what replaced a permission', async () => {
      spyOnMembers();
      vi.useFakeTimers({ toFake: ['Date'] });
      const grant = (regionId: string, officeCode: string) =>
        useCase.grantPermission(context, {
          userId: 'user-b',
          role: CamsRole.TrialAttorney,
          regionId,
          officeCode,
        });

      vi.setSystemTime(new Date('2026-11-02T10:00:00.000Z'));
      await grant(MANHATTAN.regionId, MANHATTAN.officeCode);
      vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'));
      const { result } = await grant(MANHATTAN.regionId, 'all');
      vi.setSystemTime(new Date('2026-11-25T10:00:00.000Z'));
      await useCase.removePermission(context, {
        userId: 'user-b',
        permissionId: result.permission.id,
      });

      const firstPage = await useCase.getPermissionChanges(context, { limit: 3, offset: 0 });
      const secondPage = await useCase.getPermissionChanges(context, { limit: 3, offset: 3 });

      const manhattan = {
        role: CamsRole.TrialAttorney,
        regionId: MANHATTAN.regionId,
        officeCode: MANHATTAN.officeCode,
      };
      const allOffices = {
        role: CamsRole.TrialAttorney,
        regionId: MANHATTAN.regionId,
        officeCode: null,
      };
      expect(firstPage.totalCount).toEqual(4);
      expect(
        [...firstPage.data, ...secondPage.data].map(({ kind, previous, next, performedAt }) => ({
          kind,
          previous,
          next,
          performedAt,
        })),
      ).toEqual([
        {
          kind: 'removed',
          previous: allOffices,
          next: null,
          performedAt: '2026-11-25T10:00:00.000Z',
        },
        {
          kind: 'replaced',
          previous: manhattan,
          next: allOffices,
          performedAt: '2026-11-20T10:00:00.000Z',
        },
        {
          kind: 'granted',
          previous: null,
          next: allOffices,
          performedAt: '2026-11-20T10:00:00.000Z',
        },
        {
          kind: 'granted',
          previous: null,
          next: manhattan,
          performedAt: '2026-11-02T10:00:00.000Z',
        },
      ]);
    });

    // No Region ('none') must never be read as All Regions (null) or the reverse: each filter keeps
    // only its own changes. The Manhattan grant shows an office is left out of both.
    const NO_REGION_SCOPE = { regionId: NO_REGION, officeCode: NO_REGION };
    test.each([
      { filter: 'No Region', scope: NO_REGION_SCOPE, kept: NO_REGION_SCOPE },
      {
        filter: 'All Regions',
        scope: { regionId: 'all', officeCode: 'all' },
        kept: { regionId: null, officeCode: null },
      },
    ])(
      'should list only the changes to $filter permissions when filtered by $filter',
      async ({ scope, kept }) => {
        spyOnMembers();
        const grant = (userId: string, regionId: string, officeCode: string) =>
          useCase.grantPermission(context, {
            userId,
            role: CamsRole.TrialAttorney,
            regionId,
            officeCode,
          });
        await grant('user-a', NO_REGION, NO_REGION);
        await grant('user-a', MANHATTAN.regionId, MANHATTAN.officeCode);
        await grant('user-b', 'all', 'all');

        const { data, totalCount } = await useCase.getPermissionChanges(context, {
          limit: 20,
          offset: 0,
          scopes: [scope],
        });

        expect(totalCount).toEqual(1);
        expect(data.map(({ kind, next }) => ({ kind, next }))).toEqual([
          { kind: 'granted', next: { role: CamsRole.TrialAttorney, ...kept } },
        ]);
      },
    );

    test('should grant a permission, list it, and treat a repeat grant as already held', async () => {
      spyOnMembers();
      const request: RoleAssignmentGrantRequest = {
        userId: 'user-b',
        role: CamsRole.TrialAttorney,
        regionId: MANHATTAN.regionId,
        officeCode: MANHATTAN.officeCode,
      };

      const first = await useCase.grantPermission(context, request);
      const repeat = await useCase.grantPermission(context, request);
      const { data } = await useCase.getCamsUsers(context, { name: 'Bob', limit: 20, offset: 0 });

      expect(first.created).toBe(true);
      expect(repeat).toEqual({
        result: { permission: first.result.permission, replaced: [] },
        created: false,
      });
      expect(data[0].permissions).toEqual([first.result.permission]);
    });

    test('should remove a granted permission by its id, and change nothing when removing it again', async () => {
      spyOnMembers();
      const { result } = await useCase.grantPermission(context, {
        userId: 'user-b',
        role: CamsRole.Auditor,
        regionId: 'all',
        officeCode: 'all',
      });
      const removal = { userId: 'user-b', permissionId: result.permission.id };
      const auditSpy = vi.spyOn(MockMongoRepository.prototype, 'create');

      await useCase.removePermission(context, removal);
      await useCase.removePermission(context, removal);
      const { data } = await useCase.getCamsUsers(context, { name: 'Bob', limit: 20, offset: 0 });

      expect(data[0].permissions).not.toContainEqual(
        expect.objectContaining({ id: result.permission.id }),
      );
      expect(auditSpy).toHaveBeenCalledTimes(1);
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DEACTIVATED', role: CamsRole.Auditor }),
      );
    });

    test('should let a Super User grant Privileged Identity User and remove it', async () => {
      spyOnMembers();
      const { result } = await useCase.grantPermission(context, {
        userId: 'user-b',
        role: CamsRole.PrivilegedIdentityUser,
        regionId: 'all',
        officeCode: 'all',
      });
      const held = async () =>
        (await useCase.getCamsUsers(context, { name: 'Bob', limit: 20, offset: 0 })).data[0]
          .permissions;

      expect(await held()).toEqual([result.permission]);

      await useCase.removePermission(context, {
        userId: 'user-b',
        permissionId: result.permission.id,
      });

      expect(await held()).toEqual([]);
    });

    // One test per kind of change a Super User can make to a user, read back as Change History rows.
    // A permission is a role in a scope (one office, a whole region, or All Regions); a grant
    // replaces the same role's permissions whose scope contains it or is contained by it, and a
    // replacing grant adds a row for the grant plus one for each permission it replaced.
    describe('Change History rows for each kind of change', () => {
      const ATTORNEY = CamsRole.TrialAttorney;
      const manhattan = { role: ATTORNEY, regionId: '2', officeCode: MANHATTAN.officeCode };
      const buffalo = { role: ATTORNEY, regionId: '2', officeCode: BUFFALO.officeCode };
      const region2 = { role: ATTORNEY, regionId: '2', officeCode: null };
      const seattle = { role: ATTORNEY, regionId: '18', officeCode: SEATTLE.officeCode };
      const allRegions = { role: ATTORNEY, regionId: null, officeCode: null };
      const superUser = { role: CamsRole.SuperUser, regionId: null, officeCode: null };
      type Snapshot = { role: CamsRoleType; regionId: string | null; officeCode: string | null };

      let day = 0;

      beforeEach(() => {
        spyOnMembers();
        vi.useFakeTimers({ toFake: ['Date'] });
        day = 0;
      });

      // Each change happens on its own day, so a test can read back just the latest change's rows.
      function nextDay() {
        day += 1;
        vi.setSystemTime(new Date(Date.UTC(2026, 10, day, 10)));
      }

      function grant(snapshot: Snapshot, userId = 'user-b') {
        nextDay();
        return useCase.grantPermission(context, {
          userId,
          role: snapshot.role,
          regionId: snapshot.regionId ?? 'all',
          officeCode: snapshot.officeCode ?? 'all',
        });
      }

      function remove(permissionId: string, userId = 'user-b') {
        nextDay();
        return useCase.removePermission(context, { userId, permissionId });
      }

      async function allRows() {
        const { data, totalCount } = await useCase.getPermissionChanges(context, {
          limit: 100,
          offset: 0,
        });
        expect(data).toHaveLength(totalCount);
        return data;
      }

      // The rows written by the latest change. Rows from one grant share a time, and replaced rows
      // among themselves are ordered by audit id, so they are compared in any order.
      async function latestRows() {
        const rows = await allRows();
        return rows
          .filter((row) => row.performedAt === rows[0].performedAt)
          .map(({ kind, previous, next }) => ({ kind, previous, next }));
      }

      async function activePermissions() {
        const { data } = await useCase.getCamsUsers(context, { name: 'Bob', limit: 20, offset: 0 });
        return data[0].permissions.map(({ role, regionId, officeCode }) => ({
          role,
          regionId,
          officeCode,
        }));
      }

      // Exactly these permissions are active, in any order.
      async function expectHeld(...expected: Snapshot[]) {
        const held = await activePermissions();
        expect(held).toHaveLength(expected.length);
        expect(held).toEqual(expect.arrayContaining(expected));
      }

      // CAMS-941 Slice 4: filtering by CAMS User Name.
      async function rowsFor(name: string) {
        return useCase.getPermissionChanges(context, { limit: 100, offset: 0, name });
      }

      test("filtered by name: only the matching user's changes, and none for the Super User who made them", async () => {
        const self = getCamsUserReference(context.session.user);
        // The Super User is a CAMS user too, so their name does match one; only who the changes
        // were made to keeps them out.
        spyOnMembers([...members, self]);
        await grant(manhattan, 'user-a');
        await grant(manhattan, 'user-b');

        const bob = await rowsFor('baker');
        expect(bob.totalCount).toEqual(1);
        expect(bob.data.map((row) => row.userId)).toEqual(['user-b']);

        // Every change above was made by the signed-in Super User, to someone else.
        expect(await rowsFor(self.name)).toEqual({ data: [], totalCount: 0 });
      });

      test("filtered by name, a later page: the total counts only the matching user's changes", async () => {
        await grant(manhattan, 'user-b');
        await grant(seattle, 'user-b');
        await grant(manhattan, 'user-a');

        const page = await useCase.getPermissionChanges(context, {
          limit: 1,
          offset: 1,
          name: 'baker',
        });

        expect(page.totalCount).toEqual(2);
        expect(page.data.map((row) => row.userId)).toEqual(['user-b']);
      });

      // CAMS-806 Slice 3: a former member has no current name to match against, so they are matched
      // by any name recorded on their own history rows instead.
      test('filtered by the name of someone no longer a CAMS user: their history is found', async () => {
        await grant(manhattan, 'user-b');
        // Bob has since left the group.
        spyOnMembers(members.filter((member) => member.id !== 'user-b'));
        resetCamsUsersCache();

        const bob = await rowsFor('baker');
        expect(bob.totalCount).toEqual(1);
        expect(bob.data.map((row) => row.userId)).toEqual(['user-b']);
      });

      test('filtered by a name matching neither a current nor a former member: no rows', async () => {
        await grant(manhattan, 'user-b');
        spyOnMembers(members.filter((member) => member.id !== 'user-b'));
        resetCamsUsersCache();

        expect(await rowsFor('zzzz')).toEqual({ data: [], totalCount: 0 });
      });

      test("with no name filter: every change, including a former CAMS user's", async () => {
        await grant(manhattan, 'user-b');
        spyOnMembers(members.filter((member) => member.id !== 'user-b'));
        resetCamsUsersCache();

        expect((await allRows()).map((row) => row.userId)).toEqual(['user-b']);
      });

      test('a current member is still matched only by their current name: their old, pre-rename name no longer finds them, but their current name still surfaces rows recorded under the old one', async () => {
        await grant(manhattan, 'user-b');
        // Bob Baker legally changes his name to Robert Banks, remaining a CAMS user throughout.
        spyOnMembers([
          ...members.filter((member) => member.id !== 'user-b'),
          { id: 'user-b', name: 'Robert Banks', email: 'bob.baker@example.com' },
        ]);
        resetCamsUsersCache();
        await grant(seattle, 'user-b');

        expect(await rowsFor('baker')).toEqual({ data: [], totalCount: 0 });
        const current = await rowsFor('banks');
        expect(current.totalCount).toEqual(2);
        expect(current.data.map((row) => row.userId)).toEqual(['user-b', 'user-b']);
      });

      // CAMS-806: a known, accepted limitation -- see getPermissionChanges's doc comment. Bob is
      // renamed with no change recorded under the new name before he leaves, so only his old name
      // finds his history once he is gone; his newest name never does.
      test('a renamed former member with no change recorded under their new name: only their old name finds them', async () => {
        await grant(manhattan, 'user-b');
        // Bob Baker legally changes his name to Robert Banks, then leaves without any further change.
        spyOnMembers([
          ...members.filter((member) => member.id !== 'user-b'),
          { id: 'user-b', name: 'Robert Banks', email: 'bob.baker@example.com' },
        ]);
        resetCamsUsersCache();
        spyOnMembers(members.filter((member) => member.id !== 'user-b'));
        resetCamsUsersCache();

        const oldName = await rowsFor('baker');
        expect(oldName.totalCount).toEqual(1);
        expect(oldName.data.map((row) => row.userId)).toEqual(['user-b']);
        expect(await rowsFor('banks')).toEqual({ data: [], totalCount: 0 });
      });

      // CAMS-806: matchingUserIds unions current and former matches; this pins that union rather
      // than one replacing the other, which would silently drop one of the two users' history.
      test('a name matching both a current and a former member: rows for both', async () => {
        spyOnMembers([...members, { id: 'user-f', name: 'Fred Baker', email: 'fred@example.com' }]);
        resetCamsUsersCache();
        await grant(manhattan, 'user-b');
        await grant(seattle, 'user-f');
        // Fred Baker leaves; Bob Baker remains a current member.
        spyOnMembers(members);
        resetCamsUsersCache();

        const bakers = await rowsFor('baker');
        expect(bakers.totalCount).toEqual(2);
        expect(bakers.data.map((row) => row.userId)).toEqual(
          expect.arrayContaining(['user-b', 'user-f']),
        );
      });

      test('a new role: one row, (none) to the role and scope', async () => {
        await grant(manhattan);

        expect(await latestRows()).toEqual([{ kind: 'granted', previous: null, next: manhattan }]);
      });

      test('the same role in another region: one row, and the first region is kept', async () => {
        await grant(manhattan);
        await grant(seattle);

        expect(await latestRows()).toEqual([{ kind: 'granted', previous: null, next: seattle }]);
        await expectHeld(manhattan, seattle);
      });

      test('the same role in another office of the same region: one row, and both offices are kept', async () => {
        await grant(manhattan);
        await grant(buffalo);

        expect(await latestRows()).toEqual([{ kind: 'granted', previous: null, next: buffalo }]);
        await expectHeld(manhattan, buffalo);
      });

      test('another role in the same scope: one row, and the first role is kept', async () => {
        const auditor = { ...manhattan, role: CamsRole.Auditor };
        await grant(manhattan);
        await grant(auditor);

        expect(await latestRows()).toEqual([{ kind: 'granted', previous: null, next: auditor }]);
        await expectHeld(manhattan, auditor);
      });

      test.each([
        { change: 'widening an office to its region', from: manhattan, to: region2 },
        { change: 'widening a region to All Regions', from: region2, to: allRegions },
        { change: 'narrowing a region to one of its offices', from: region2, to: manhattan },
        { change: 'narrowing All Regions to one region', from: allRegions, to: region2 },
        { change: 'narrowing All Regions to one office', from: allRegions, to: seattle },
      ])('$change: a grant row and a replacement row', async ({ from, to }) => {
        await grant(from);
        await grant(to);

        const rows = await latestRows();
        expect(rows).toHaveLength(2);
        expect(rows).toEqual(
          expect.arrayContaining([
            { kind: 'granted', previous: null, next: to },
            { kind: 'replaced', previous: from, next: to },
          ]),
        );
        expect(await activePermissions()).toEqual([to]);
      });

      test('a grant that covers some of the permissions: replaces those and keeps the others', async () => {
        await grant(manhattan);
        await grant(seattle);
        await grant(region2);

        const rows = await latestRows();
        expect(rows).toHaveLength(2);
        expect(rows).toEqual(
          expect.arrayContaining([
            { kind: 'granted', previous: null, next: region2 },
            { kind: 'replaced', previous: manhattan, next: region2 },
          ]),
        );
        await expectHeld(seattle, region2);
      });

      test('widening to All Regions: a grant row and a replacement row for every region and office it covers', async () => {
        await grant(manhattan);
        await grant(buffalo);
        await grant(seattle);
        await grant(allRegions);

        const rows = await latestRows();
        expect(rows).toHaveLength(4);
        expect(rows).toEqual(
          expect.arrayContaining([
            { kind: 'granted', previous: null, next: allRegions },
            { kind: 'replaced', previous: manhattan, next: allRegions },
            { kind: 'replaced', previous: buffalo, next: allRegions },
            { kind: 'replaced', previous: seattle, next: allRegions },
          ]),
        );
        expect(await activePermissions()).toEqual([allRegions]);
      });

      // CAMS-941 (cams-x52wz.11): the scope filter and New read the replacing scope from the
      // replacement's own record, so a replacing grant whose audit write failed still counts.
      test('a replacement whose replacing grant was not audited: found by the scope that replaced it', async () => {
        await grant(manhattan);
        const create = MockMongoRepository.prototype.create;
        vi.spyOn(MockMongoRepository.prototype, 'create').mockImplementation(function (
          this: MockMongoRepository,
          item,
        ) {
          if (item.documentType === 'ROLE_ASSIGNMENT_AUDIT' && item.action === 'CREATED') {
            return Promise.reject(new Error('audit write failed'));
          }
          return create.call(this, item);
        });
        await grant(region2);

        const { data } = await useCase.getPermissionChanges(context, {
          limit: 100,
          offset: 0,
          scopes: [{ regionId: '2', officeCode: 'all' }],
        });

        expect(data.map(({ kind, previous, next }) => ({ kind, previous, next }))).toEqual([
          { kind: 'replaced', previous: manhattan, next: region2 },
        ]);
      });

      test('a removal: one row, the role and scope to (none)', async () => {
        const { result } = await grant(manhattan);
        await remove(result.permission.id);

        expect(await latestRows()).toEqual([{ kind: 'removed', previous: manhattan, next: null }]);
      });

      test('a Super User removing one of their own other permissions: one row, the role and scope to (none)', async () => {
        const self = getCamsUserReference(context.session.user);
        spyOnMembers([...members, self]);
        const { result } = await grant(manhattan, self.id);
        await remove(result.permission.id, self.id);

        expect(await latestRows()).toEqual([{ kind: 'removed', previous: manhattan, next: null }]);
      });

      test('a Super User grant: one row, (none) to Super User', async () => {
        await grant(superUser);

        expect(await latestRows()).toEqual([{ kind: 'granted', previous: null, next: superUser }]);
      });

      test('removing a Super User while another remains: one row, Super User to (none)', async () => {
        await grant(superUser, 'user-a');
        const { result } = await grant(superUser);
        await remove(result.permission.id);

        expect(await latestRows()).toEqual([{ kind: 'removed', previous: superUser, next: null }]);
        await expectHeld();
      });

      describe('changes that add no row', () => {
        test('granting a permission the user already holds', async () => {
          await grant(manhattan);
          await grant(manhattan);

          expect(await allRows()).toHaveLength(1);
        });

        test('granting Super User again', async () => {
          await grant(superUser);
          await grant(superUser);

          expect(await allRows()).toHaveLength(1);
        });

        test('removing a permission that was already removed', async () => {
          const { result } = await grant(manhattan);
          await remove(result.permission.id);
          await remove(result.permission.id);

          expect((await allRows()).map((row) => row.kind)).toEqual(['removed', 'granted']);
        });

        test('removing a permission that was replaced', async () => {
          const { result } = await grant(manhattan);
          await grant(region2);
          const before = await allRows();

          await remove(result.permission.id);

          expect(await allRows()).toEqual(before);
        });

        test('a Super User removing their own Super User permission', async () => {
          const self = getCamsUserReference(context.session.user);
          spyOnMembers([...members, self]);
          // Another Super User remains, so only the self-removal rule can refuse this.
          await grant(superUser, 'user-a');
          const { result } = await grant(superUser, self.id);

          await expect(remove(result.permission.id, self.id)).rejects.toThrow(
            'You cannot remove your own Super User permission.',
          );

          expect(await allRows()).toHaveLength(2);
        });

        test('removing the last Super User', async () => {
          const { result } = await grant(superUser);

          await expect(remove(result.permission.id)).rejects.toThrow(
            'CAMS must keep at least one Super User.',
          );

          expect(await allRows()).toHaveLength(1);
          expect(await activePermissions()).toEqual([superUser]);
        });
      });
    });
  });
});
