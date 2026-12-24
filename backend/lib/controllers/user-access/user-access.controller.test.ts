import { vi } from 'vitest';
import { ApplicationContext } from '../../adapters/types/basic';
import { createMockApplicationContext, getTheThrownError } from '../../testing/testing-utilities';
import { UserAccessController } from './user-access.controller';
import { UserAccessUseCase } from '../../use-cases/user-access/user-access';
import { CamsRole } from '@common/cams/roles';
import {
  CamsUserWithPermissions,
  PermissionChange,
  UserRoleAssignment,
} from '@common/cams/user-access';
import { BadRequestError } from '../../common-errors/bad-request';
import * as FinalizeDeferrableModule from '../../deferrable/finalize-deferrable';

const GRANT_PARAMS = {
  userId: 'user-a',
  role: CamsRole.TrialAttorney,
  regionId: '2',
  officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
};

const REMOVE_PARAMS = { userId: 'user-a', permissionId: 'assignment-1' };

describe('UserAccessController', () => {
  let context: ApplicationContext;

  const users: CamsUserWithPermissions[] = [
    { id: 'user-a', name: 'Alice Adams', email: 'alice@example.com', permissions: [] },
  ];

  const assignment = {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: 'assignment-1',
    userId: 'user-a',
  } as UserRoleAssignment;

  beforeEach(async () => {
    vi.restoreAllMocks();
    context = await createMockApplicationContext();
    context.featureFlags['cams-role-assignments'] = true;
    context.session.user.roles = [CamsRole.SuperUser];
    context.request.method = 'GET';
    context.request.params = { resource: 'users' };
    context.request.query = {};
    context.request.url = 'http://localhost/api/user-access/users';
  });

  async function handle() {
    return new UserAccessController(context).handleRequest(context);
  }

  describe('access', () => {
    test.each([
      {
        case: 'the cams-role-assignments flag is off',
        setup: () => (context.featureFlags['cams-role-assignments'] = false),
      },
      {
        case: 'the user is not a SuperUser',
        setup: () => (context.session.user.roles = [CamsRole.CaseAssignmentManager]),
      },
      { case: 'the user has no roles', setup: () => (context.session.user.roles = undefined) },
    ])('should return 403 when $case', async ({ setup }) => {
      setup();
      const getSpy = vi.spyOn(UserAccessUseCase.prototype, 'getCamsUsers');
      const grantSpy = vi.spyOn(UserAccessUseCase.prototype, 'grantPermission');
      const removeSpy = vi.spyOn(UserAccessUseCase.prototype, 'removePermission');
      const changesSpy = vi.spyOn(UserAccessUseCase.prototype, 'getPermissionChanges');

      for (const [method, params] of [
        ['GET', { resource: 'users' }],
        ['GET', { resource: 'changes' }],
        ['PUT', GRANT_PARAMS],
        ['DELETE', REMOVE_PARAMS],
      ] as const) {
        context.request.method = method;
        context.request.params = { ...params };
        const error = await getTheThrownError(handle);
        expect(error).toEqual(expect.objectContaining({ status: 403 }));
      }
      expect(getSpy).not.toHaveBeenCalled();
      expect(grantSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
      expect(changesSpy).not.toHaveBeenCalled();
    });
  });

  describe('GET users', () => {
    test('should default to 20 users from the start and return pagination', async () => {
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getCamsUsers')
        .mockResolvedValue({ data: users, totalCount: 41 });

      const response = await handle();

      expect(spy).toHaveBeenCalledWith(context, {
        limit: 20,
        offset: 0,
        name: undefined,
        email: undefined,
      });
      expect(response.statusCode).toEqual(200);
      expect(response.body).toEqual({
        meta: { self: 'http://localhost/api/user-access/users' },
        pagination: { count: 1, totalCount: 41, currentPage: 1, totalPages: 3, limit: 20 },
        data: users,
      });
    });

    test('should pass the paging and filter query parameters through', async () => {
      context.request.query = { limit: '10', offset: '30', name: 'ali', email: 'example' };
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getCamsUsers')
        .mockResolvedValue({ data: users, totalCount: 41 });

      const response = await handle();

      expect(spy).toHaveBeenCalledWith(context, {
        limit: 10,
        offset: 30,
        name: 'ali',
        email: 'example',
      });
      expect(response.body.pagination).toEqual(
        expect.objectContaining({ currentPage: 4, totalPages: 5, limit: 10 }),
      );
    });

    test.each([
      {
        query: { name: '  sarah ', email: '\tsarah@example.com\n' },
        name: 'sarah',
        email: 'sarah@example.com',
      },
      { query: { name: '   ', email: '' }, name: undefined, email: undefined },
    ])(
      'should trim the filters and treat blank ones as absent for $query',
      async ({ query, name, email }) => {
        context.request.query = query;
        const spy = vi
          .spyOn(UserAccessUseCase.prototype, 'getCamsUsers')
          .mockResolvedValue({ data: [], totalCount: 0 });

        await handle();

        expect(spy).toHaveBeenCalledWith(context, expect.objectContaining({ name, email }));
      },
    );

    test('should use the first value and not throw when a filter repeats in the query string', async () => {
      // CamsDict claims every value is a string, but Express's req.query holds an array for a
      // repeated key (e.g. `?name=a&name=b`); this simulates that real runtime shape.
      context.request.query = {
        name: ['sarah', 'other'],
      } as unknown as typeof context.request.query;
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getCamsUsers')
        .mockResolvedValue({ data: [], totalCount: 0 });

      await handle();

      expect(spy).toHaveBeenCalledWith(context, expect.objectContaining({ name: 'sarah' }));
    });

    test.each([
      { query: { limit: 'abc', offset: 'xyz' } },
      { query: { limit: '0', offset: '-5' } },
    ])('should fall back to the defaults for invalid paging $query', async ({ query }) => {
      context.request.query = query;
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getCamsUsers')
        .mockResolvedValue({ data: [], totalCount: 0 });

      await handle();

      expect(spy).toHaveBeenCalledWith(context, expect.objectContaining({ limit: 20, offset: 0 }));
    });
  });

  describe('GET users filtered by region and office', () => {
    function spyOnUsers() {
      return vi
        .spyOn(UserAccessUseCase.prototype, 'getCamsUsers')
        .mockResolvedValue({ data: [], totalCount: 0 });
    }

    test('should pass the Region and Offices filter to the use case', async () => {
      context.request.query = { scopes: 'all:all,2:USTP_CAMS_Region_2_Office_Manhattan' };
      const spy = spyOnUsers();

      await handle();

      expect(spy).toHaveBeenCalledWith(
        context,
        expect.objectContaining({
          scopes: [
            { regionId: 'all', officeCode: 'all' },
            { regionId: '2', officeCode: 'USTP_CAMS_Region_2_Office_Manhattan' },
          ],
        }),
      );
    });

    test('should return 400 for malformed scopes', async () => {
      context.request.query = { scopes: '2' };
      const spy = spyOnUsers();

      const error = await getTheThrownError(handle);

      expect(error).toEqual(
        expect.objectContaining({
          status: 400,
          message: 'Scopes must be comma-separated regionId:officeCode pairs.',
        }),
      );
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('GET users filtered by role', () => {
    test.each([
      { roles: 'SuperUser,Auditor', expected: [CamsRole.SuperUser, CamsRole.Auditor] },
      { roles: 'Auditor,Auditor', expected: [CamsRole.Auditor] },
      { roles: '  ', expected: undefined },
      { roles: undefined, expected: undefined },
    ])('should pass roles $roles to the use case as $expected', async ({ roles, expected }) => {
      context.request.query = { roles } as typeof context.request.query;
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getCamsUsers')
        .mockResolvedValue({ data: [], totalCount: 0 });

      await handle();

      expect(spy.mock.calls[0][1].roles).toEqual(expected);
    });

    // The UI joins roles with no spaces; anything else is malformed, not tidied up.
    test.each(['Janitor', 'SuperUser,Janitor', 'SuperUser,', 'SuperUser, Auditor', 'superuser'])(
      'should return 400 for roles %j',
      async (roles) => {
        context.request.query = { roles };
        const spy = vi.spyOn(UserAccessUseCase.prototype, 'getCamsUsers');

        const error = await getTheThrownError(handle);

        expect(error).toEqual(
          expect.objectContaining({
            status: 400,
            message: 'Roles must be comma-separated CAMS roles.',
          }),
        );
        expect(spy).not.toHaveBeenCalled();
      },
    );
  });

  describe('GET changes', () => {
    const change: PermissionChange = {
      auditId: 'audit-1',
      assignmentId: 'assignment-1',
      userId: 'user-a',
      userName: 'Sarah Williams',
      performedBy: 'super-1',
      performedByName: 'Maria Garcia',
      performedAt: '2026-11-25T10:00:00.000Z',
      kind: 'removed',
      previous: { role: CamsRole.TrialAttorney, regionId: '02', officeCode: null },
      next: null,
    };

    beforeEach(() => {
      context.request.params = { resource: 'changes' };
      context.request.url = 'http://localhost/api/user-access/changes';
    });

    test('should default to the first 20 changes and return pagination', async () => {
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getPermissionChanges')
        .mockResolvedValue({ data: [change], totalCount: 41 });

      const response = await handle();

      expect(spy).toHaveBeenCalledWith(context, { limit: 20, offset: 0 });
      expect(response.statusCode).toEqual(200);
      expect(response.body).toEqual({
        meta: { self: 'http://localhost/api/user-access/changes' },
        pagination: { count: 1, totalCount: 41, currentPage: 1, totalPages: 3, limit: 20 },
        data: [change],
      });
    });

    test('should pass the paging query parameters through', async () => {
      context.request.query = { limit: '10', offset: '30' };
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getPermissionChanges')
        .mockResolvedValue({ data: [change], totalCount: 41 });

      const response = await handle();

      expect(spy).toHaveBeenCalledWith(context, { limit: 10, offset: 30 });
      expect(response.body.pagination).toEqual(
        expect.objectContaining({ currentPage: 4, totalPages: 5, limit: 10 }),
      );
    });

    // Only an absent value takes the default; anything else reaches the use case unaltered for it to
    // validate (the use-case tests own the paging rules).
    test.each([
      { query: { limit: 'abc', offset: '1.5' }, paging: { limit: NaN, offset: 1.5 } },
      { query: { limit: '', offset: '' }, paging: { limit: 0, offset: 0 } },
      { query: { limit: '101', offset: '-1' }, paging: { limit: 101, offset: -1 } },
    ])(
      'should pass invalid paging $query to the use case, not default it',
      async ({ query, paging }) => {
        context.request.query = query;
        const spy = vi
          .spyOn(UserAccessUseCase.prototype, 'getPermissionChanges')
          .mockResolvedValue({ data: [], totalCount: 0 });

        await handle();

        expect(spy).toHaveBeenCalledWith(context, paging);
      },
    );

    // CAMS-941 Slice 4: the CAMS User Name filter, read as the CAMS Users list reads its name.
    test.each([
      { query: { name: '  Sarah ' }, name: 'Sarah' },
      { query: { name: '   ' }, name: undefined },
    ])('should pass the name filter $query to the use case as $name', async ({ query, name }) => {
      context.request.query = query;
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getPermissionChanges')
        .mockResolvedValue({ data: [], totalCount: 0 });

      await handle();

      expect(spy).toHaveBeenCalledWith(context, { limit: 20, offset: 0, name });
    });

    test('should use the first name and not throw when the name repeats in the query string', async () => {
      // Express's req.query holds an array for a repeated key (e.g. `?name=a&name=b`).
      context.request.query = {
        name: ['sarah', 'other'],
      } as unknown as typeof context.request.query;
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'getPermissionChanges')
        .mockResolvedValue({ data: [], totalCount: 0 });

      await handle();

      expect(spy).toHaveBeenCalledWith(context, { limit: 20, offset: 0, name: 'sarah' });
    });

    // CAMS-941 Slice 5: the Region and Offices filter, as comma-separated regionId:officeCode pairs.
    // A repeated key takes the first value, as the name tests above show for the shared helper.
    function spyOnChanges() {
      return vi
        .spyOn(UserAccessUseCase.prototype, 'getPermissionChanges')
        .mockResolvedValue({ data: [], totalCount: 0 });
    }

    test('should pass the Region and Offices filter to the use case', async () => {
      context.request.query = {
        scopes: 'all:all,2:all,2:USTP_CAMS_Region_2_Office_Manhattan',
      };
      const spy = spyOnChanges();

      await handle();

      expect(spy).toHaveBeenCalledWith(context, {
        limit: 20,
        offset: 0,
        scopes: [
          { regionId: 'all', officeCode: 'all' },
          { regionId: '2', officeCode: 'all' },
          { regionId: '2', officeCode: 'USTP_CAMS_Region_2_Office_Manhattan' },
        ],
      });
    });

    test('should not filter by scope when scopes is blank', async () => {
      context.request.query = { scopes: '  ' };
      const spy = spyOnChanges();

      await handle();

      expect(spy).toHaveBeenCalledWith(context, { limit: 20, offset: 0, scopes: undefined });
    });

    // The UI joins pairs with no spaces; anything else is malformed, not tidied up.
    test.each(['2', '2:', ':all', '2:all:extra', '2:all,,3:all', '2:all,', '2:all, 3:all'])(
      'should return 400 for malformed scopes %j',
      async (scopes) => {
        context.request.query = { scopes };
        const spy = vi.spyOn(UserAccessUseCase.prototype, 'getPermissionChanges');

        const error = await getTheThrownError(handle);

        expect(error).toEqual(
          expect.objectContaining({
            status: 400,
            message: 'Scopes must be comma-separated regionId:officeCode pairs.',
          }),
        );
        expect(spy).not.toHaveBeenCalled();
      },
    );

    test('should pass a selection given more than once once', async () => {
      context.request.query = { scopes: '2:all,18:all,2:all' };
      const spy = spyOnChanges();

      await handle();

      expect(spy).toHaveBeenCalledWith(context, {
        limit: 20,
        offset: 0,
        scopes: [
          { regionId: '2', officeCode: 'all' },
          { regionId: '18', officeCode: 'all' },
        ],
      });
    });

    // As for a grant: no permission names an office without its region, so this could match nothing.
    test('should return 400 for an office without its region', async () => {
      context.request.query = { scopes: '2:all,all:USTP_CAMS_Region_2_Office_Manhattan' };
      const spy = vi.spyOn(UserAccessUseCase.prototype, 'getPermissionChanges');

      const error = await getTheThrownError(handle);

      expect(error).toEqual(
        expect.objectContaining({ status: 400, message: 'An office needs its region.' }),
      );
      expect(spy).not.toHaveBeenCalled();
    });

    // CAMS-943 Slice 4: the No Region option is none:none.
    test('should pass a No Region selection to the use case', async () => {
      context.request.query = { scopes: 'none:none,2:all' };
      const spy = spyOnChanges();

      await handle();

      expect(spy).toHaveBeenCalledWith(context, {
        limit: 20,
        offset: 0,
        scopes: [
          { regionId: 'none', officeCode: 'none' },
          { regionId: '2', officeCode: 'all' },
        ],
      });
    });

    // Half a No Region pair names no permission, so it could match nothing. Any pair in the list
    // counts, not just the first. all:none also breaks "An office needs its region."; this check
    // runs first because its message says what is wrong.
    test.each(['2:all,none:all', 'none:USTP_CAMS_Region_2_Office_Manhattan', '2:none', 'all:none'])(
      'should return 400 for a selection that is No Region on one side only: %j',
      async (scopes) => {
        context.request.query = { scopes };
        const spy = vi.spyOn(UserAccessUseCase.prototype, 'getPermissionChanges');

        const error = await getTheThrownError(handle);

        expect(error).toEqual(
          expect.objectContaining({
            status: 400,
            message: 'No Region must be none for both region and office.',
          }),
        );
        expect(spy).not.toHaveBeenCalled();
      },
    );

    // Every Region and Offices option at once is about 110 selections.
    test('should return 400 for more than 200 selections', async () => {
      const regions = (count: number) =>
        Array.from({ length: count }, (_, i) => `${i + 1}:all`).join(',');
      const spy = spyOnChanges();

      context.request.query = { scopes: regions(200) };
      await handle();
      expect(spy).toHaveBeenCalledTimes(1);

      context.request.query = { scopes: regions(201) };
      const error = await getTheThrownError(handle);
      expect(error).toEqual(
        expect.objectContaining({
          status: 400,
          message: 'Choose at most 200 regions and offices.',
        }),
      );
      expect(spy).toHaveBeenCalledTimes(1);
    });

    test('should return the use case’s 400 for invalid paging', async () => {
      context.request.query = { limit: 'abc' };

      const error = await getTheThrownError(handle);

      expect(error).toEqual(expect.objectContaining({ status: 400 }));
    });
  });

  describe('PUT a permission', () => {
    const permission = assignment;

    beforeEach(() => {
      context.request.method = 'PUT';
      context.request.params = { ...GRANT_PARAMS };
    });

    test('should grant the permission named by the path', async () => {
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'grantPermission')
        .mockResolvedValue({ result: { permission, replaced: [] }, created: true });

      await handle();

      expect(spy).toHaveBeenCalledWith(context, GRANT_PARAMS);
    });

    test.each([
      { created: true, statusCode: 201 },
      { created: false, statusCode: 200 },
    ])(
      'should respond $statusCode with the result when created is $created',
      async ({ created, statusCode }) => {
        vi.spyOn(UserAccessUseCase.prototype, 'grantPermission').mockResolvedValue({
          result: { permission, replaced: [] },
          created,
        });

        const response = await handle();

        expect(response.statusCode).toEqual(statusCode);
        expect(response.body).toEqual({ data: { permission, replaced: [] } });
      },
    );

    test('should pass through a 400 from the use case', async () => {
      vi.spyOn(UserAccessUseCase.prototype, 'grantPermission').mockRejectedValue(
        new BadRequestError('USER-ACCESS-USE-CASE', { message: 'A user is required.' }),
      );

      const error = await getTheThrownError(handle);

      expect(error).toEqual(
        expect.objectContaining({ status: 400, message: 'A user is required.' }),
      );
    });
  });

  describe('DELETE a permission', () => {
    beforeEach(() => {
      context.request.method = 'DELETE';
      context.request.params = { ...REMOVE_PARAMS };
    });

    test('should remove the permission whose id is in the path and respond 204 with no body', async () => {
      const spy = vi
        .spyOn(UserAccessUseCase.prototype, 'removePermission')
        .mockResolvedValue(undefined);

      const response = await handle();

      expect(spy).toHaveBeenCalledWith(context, REMOVE_PARAMS);
      expect(response.statusCode).toEqual(204);
      expect(response.body).toBeUndefined();
    });

    test('should pass through a 400 from the use case', async () => {
      vi.spyOn(UserAccessUseCase.prototype, 'removePermission').mockRejectedValue(
        new BadRequestError('USER-ACCESS-USE-CASE', { message: 'A permission is required.' }),
      );

      const error = await getTheThrownError(handle);

      expect(error).toEqual(
        expect.objectContaining({ status: 400, message: 'A permission is required.' }),
      );
    });
  });

  test('should report an unexpected use-case failure as a 500 from this controller', async () => {
    vi.spyOn(UserAccessUseCase.prototype, 'getCamsUsers').mockRejectedValue(new Error('boom'));

    const error = await getTheThrownError(handle);

    expect(error).toEqual(
      expect.objectContaining({ status: 500, module: 'USER-ACCESS-CONTROLLER' }),
    );
  });

  test.each([
    { method: 'POST', params: { resource: 'assignments' } },
    { method: 'POST', params: { resource: 'users' } },
    { method: 'PUT', params: { resource: 'users' } },
    { method: 'GET', params: GRANT_PARAMS },
    { method: 'GET', params: REMOVE_PARAMS },
    { method: 'PUT', params: REMOVE_PARAMS },
    { method: 'DELETE', params: GRANT_PARAMS },
    { method: 'DELETE', params: { resource: 'users' } },
    { method: 'GET', params: { resource: 'other' } },
    { method: 'POST', params: { resource: 'changes' } },
    { method: 'PUT', params: { resource: 'changes' } },
    { method: 'DELETE', params: { resource: 'changes' } },
  ])('should return 400 for $method $params', async ({ method, params }) => {
    context.request.method = method as 'GET';
    context.request.params = { ...params };
    const listSpy = vi.spyOn(UserAccessUseCase.prototype, 'getCamsUsers');
    const grantSpy = vi.spyOn(UserAccessUseCase.prototype, 'grantPermission');
    const removeSpy = vi.spyOn(UserAccessUseCase.prototype, 'removePermission');
    const changesSpy = vi.spyOn(UserAccessUseCase.prototype, 'getPermissionChanges');

    const error = await getTheThrownError(handle);

    expect(error).toEqual(
      expect.objectContaining({ status: 400, message: 'Unsupported HTTP Method' }),
    );
    expect(changesSpy).not.toHaveBeenCalled();
    expect(listSpy).not.toHaveBeenCalled();
    expect(grantSpy).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
  });

  test('should finalize deferred resources whether or not the request succeeds', async () => {
    const finalizeSpy = vi.spyOn(FinalizeDeferrableModule, 'finalizeDeferrable');
    vi.spyOn(UserAccessUseCase.prototype, 'getCamsUsers').mockResolvedValue({
      data: [],
      totalCount: 0,
    });

    await handle();
    context.session.user.roles = [];
    await getTheThrownError(handle);

    expect(finalizeSpy).toHaveBeenCalledTimes(2);
  });
});
