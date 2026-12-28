import { beforeEach, describe, expect, test } from 'vitest';
import { CamsRole } from '@common/cams/roles';
import { ALL_SCOPE, CamsUsersPredicate, NO_REGION } from '@common/cams/user-access';
import MockApi2 from './mock-api2';

const GRAY_BAKER_ID = 'mock-cams-user-gray-baker';

// Grants and removals change the fake API's shared users, and every test here uses Gray Baker. The
// seed gives Gray Baker no permissions, so each test starts by removing whatever the last one left.
beforeEach(async () => {
  const { data } = await MockApi2.getCamsUsers({ name: 'Gray Baker', limit: 20, offset: 0 });
  for (const permission of data[0].permissions) {
    await MockApi2.removePermission({ userId: GRAY_BAKER_ID, permissionId: permission.id });
  }
});

// The fake API keeps a simplified copy of the server's grant rules. These tests keep it from
// accepting grants the server rejects, and keep its permissions the same shape as the server's.
describe('MockApi2.grantPermission', () => {
  const grant = {
    userId: 'mock-cams-user-gray-baker',
    role: CamsRole.DataVerifier,
    reason: 'Fake API check',
  };

  test('should reject a region-wide grant in a region that does not exist', async () => {
    await expect(
      MockApi2.grantPermission({ ...grant, regionId: '99', officeCode: 'all' }),
    ).rejects.toThrow('The region does not exist.');
  });

  test('should return a permission with the email and grant time, like the server', async () => {
    const before = new Date().toISOString();

    const { data } = await MockApi2.grantPermission({ ...grant, regionId: '2', officeCode: 'all' });

    expect(data.permission).toEqual(
      expect.objectContaining({ email: 'gray.baker@example.com', regionId: '2', officeCode: null }),
    );
    expect(data.permission.assignedAt >= before).toBe(true);
  });

  test('should grant No Region for any role but Super User', async () => {
    const { data } = await MockApi2.grantPermission({
      ...grant,
      regionId: NO_REGION,
      officeCode: NO_REGION,
    });

    expect(data.permission).toEqual(
      expect.objectContaining({
        regionId: NO_REGION,
        officeCode: NO_REGION,
        activeKey: `${CamsRole.DataVerifier}|none|none`,
      }),
    );
    expect(data.replaced).toEqual([]);
  });

  test.each([
    {
      case: 'Super User with No Region',
      change: { role: CamsRole.SuperUser, regionId: NO_REGION, officeCode: NO_REGION },
      message: 'Invalid scope for this role.',
    },
    {
      case: 'No Region with an office',
      change: { regionId: NO_REGION, officeCode: 'USTP_CAMS_Region_2_Office_Manhattan' },
      message: 'No Region must be none for both region and office.',
    },
    {
      case: 'a region with no office',
      change: { regionId: '2', officeCode: NO_REGION },
      message: 'No Region must be none for both region and office.',
    },
  ])('should reject $case', async ({ change, message }) => {
    await expect(MockApi2.grantPermission({ ...grant, ...change })).rejects.toThrow(message);
  });

  test('should not replace a No Region permission when granting All Regions', async () => {
    await MockApi2.grantPermission({ ...grant, regionId: NO_REGION, officeCode: NO_REGION });

    const { data } = await MockApi2.grantPermission({
      ...grant,
      regionId: ALL_SCOPE,
      officeCode: ALL_SCOPE,
    });

    expect(data.replaced).toEqual([]);
  });
});

describe('MockApi2.removePermission', () => {
  const userId = 'mock-cams-user-gray-baker';

  async function grayBakersPermissions() {
    const { data } = await MockApi2.getCamsUsers({ name: 'Gray Baker', limit: 20, offset: 0 });
    return data[0].permissions;
  }

  test("should remove the permission with that id from the user's active permissions", async () => {
    const { data } = await MockApi2.grantPermission({
      userId,
      role: CamsRole.TrialAttorney,
      regionId: '2',
      officeCode: 'all',
    });
    expect(await grayBakersPermissions()).toContainEqual(data.permission);

    await MockApi2.removePermission({ userId, permissionId: data.permission.id });

    expect(await grayBakersPermissions()).not.toContainEqual(
      expect.objectContaining({ id: data.permission.id }),
    );
  });

  test('should change nothing when the user does not hold a permission with that id', async () => {
    await MockApi2.grantPermission({
      userId,
      role: CamsRole.Auditor,
      regionId: 'all',
      officeCode: 'all',
    });
    const before = await grayBakersPermissions();

    await MockApi2.removePermission({ userId, permissionId: 'no-such-permission' });

    expect(await grayBakersPermissions()).toEqual(before);
  });
});

describe('MockApi2.getPermissionChanges', () => {
  test('should return changes newest first, like the server', async () => {
    const { data } = await MockApi2.getPermissionChanges({ limit: 100, offset: 0 });

    const dates = data.map((change) => change.performedAt);
    expect(dates.length).toBeGreaterThan(1);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  // The Change History table keys its rows by auditId.
  test('should give every change its own audit id', async () => {
    const { data } = await MockApi2.getPermissionChanges({ limit: 100, offset: 0 });

    expect(new Set(data.map((change) => change.auditId)).size).toEqual(data.length);
  });

  test('should grant each permission to a user only once, so the history reads as one story', async () => {
    const { data } = await MockApi2.getPermissionChanges({ limit: 100, offset: 0 });

    const grants = data
      .filter((change) => change.kind === 'granted')
      .map((change) => JSON.stringify([change.userId, change.next]));
    expect(new Set(grants).size).toEqual(grants.length);
  });

  test('should return the requested page with its pagination', async () => {
    const all = await MockApi2.getPermissionChanges({ limit: 100, offset: 0 });

    const page = await MockApi2.getPermissionChanges({ limit: 2, offset: 2 });

    expect(page.data).toEqual(all.data.slice(2, 4));
    expect(page.pagination).toEqual({
      count: 2,
      totalCount: all.data.length,
      currentPage: 2,
      totalPages: Math.ceil(all.data.length / 2),
      limit: 2,
    });
  });

  // As the server does: the affected user's name contains the text, ignoring case, before paging.
  test('should keep only the changes to users whose name matches, and count only those', async () => {
    const all = await MockApi2.getPermissionChanges({ limit: 100, offset: 0 });
    const finleys = all.data.filter((change) => change.userName === 'Finley Adams');
    expect(finleys.length).toBeGreaterThan(1);
    expect(finleys.length).toBeLessThan(all.data.length);

    const page = await MockApi2.getPermissionChanges({ limit: 1, offset: 1, name: 'fINLEY' });

    expect(page.data).toEqual(finleys.slice(1, 2));
    expect(page.pagination).toEqual(
      expect.objectContaining({ totalCount: finleys.length, totalPages: finleys.length }),
    );
  });

  // As the server does (matchesScopeFilter): a change matches when its Previous or New permission is
  // in any selected scope.
  describe('by Region and Offices', () => {
    const WILMINGTON = 'USTP_CAMS_Region_3_Office_Wilmington';
    const BUFFALO = 'USTP_CAMS_Region_2_Office_Buffalo';
    const rows = (data: { userName: string; kind: string }[]) =>
      data.map((change) => [change.userName, change.kind]);

    // As on the server: an empty selection list is no filter.
    test('should not filter by scope when nothing is selected', async () => {
      const every = await MockApi2.getPermissionChanges({ limit: 100, offset: 0 });
      const none = await MockApi2.getPermissionChanges({ limit: 100, offset: 0, scopes: [] });

      expect(none.data).toEqual(every.data);
      expect(none.data.length).toBeGreaterThan(0);
    });

    test("should match Devon Adams's replacement by its New scope as well as its Previous one", async () => {
      const wilmington = await MockApi2.getPermissionChanges({
        limit: 100,
        offset: 0,
        scopes: [{ regionId: '3', officeCode: WILMINGTON }],
      });
      const national = await MockApi2.getPermissionChanges({
        limit: 100,
        offset: 0,
        scopes: [{ regionId: 'all', officeCode: 'all' }],
      });

      const replacement = wilmington.data.find((change) => change.kind === 'replaced');
      expect(replacement?.userName).toEqual('Devon Adams');
      expect(replacement?.previous?.officeCode).toEqual(WILMINGTON);
      expect(replacement?.next?.regionId).toBeNull();
      expect(national.data).toContainEqual(replacement);
    });

    test('should keep the changes in each selected scope, and count only those', async () => {
      const page = await MockApi2.getPermissionChanges({
        limit: 100,
        offset: 0,
        scopes: [
          { regionId: '2', officeCode: 'all' },
          { regionId: '2', officeCode: BUFFALO },
        ],
      });

      // Region 2 - All Offices: Casey's region-wide replacement and grant only, not the Manhattan
      // or Buffalo rows (exact, not hierarchical). Buffalo: Finley's removal and grant, Blair's grant.
      expect(rows(page.data)).toEqual([
        ['Finley Adams', 'removed'],
        ['Casey Adams', 'replaced'],
        ['Casey Adams', 'granted'],
        ['Finley Adams', 'granted'],
        ['Blair Adams', 'granted'],
      ]);
      expect(page.pagination.totalCount).toEqual(5);
    });

    test('should keep only the named user’s changes in the selected scopes', async () => {
      // Devon has three changes; the national grant is outside Wilmington.
      const page = await MockApi2.getPermissionChanges({
        limit: 100,
        offset: 0,
        name: 'devon',
        scopes: [{ regionId: '3', officeCode: WILMINGTON }],
      });

      expect(rows(page.data)).toEqual([
        ['Devon Adams', 'replaced'],
        ['Devon Adams', 'granted'],
      ]);
      expect(page.pagination.totalCount).toEqual(2);
    });
  });
});

describe('MockApi2.getCamsUsers filtered by region and office', () => {
  const userId = 'mock-cams-user-gray-baker';
  const grayBaker = { name: 'Gray Baker', limit: 20, offset: 0 };

  test('should list only users holding a matching permission, with only those', async () => {
    const region = { regionId: '2', officeCode: 'all' };
    const { data: granted } = await MockApi2.grantPermission({
      userId,
      role: CamsRole.TrialAttorney,
      ...region,
    });
    await MockApi2.grantPermission({
      userId,
      role: CamsRole.DataVerifier,
      regionId: 'all',
      officeCode: 'all',
    });

    const { data } = await MockApi2.getCamsUsers({ ...grayBaker, scopes: [region] });

    expect(data[0].permissions).toEqual([granted.permission]);
  });

  test('should leave out users with no matching permission and not count them', async () => {
    const { data, pagination } = await MockApi2.getCamsUsers({
      ...grayBaker,
      scopes: [{ regionId: '2', officeCode: 'all' }],
    });

    expect(data).toEqual([]);
    expect(pagination!.totalCount).toEqual(0);
  });
});

describe('MockApi2.getCamsUsers filtered by role', () => {
  const page = { limit: 20, offset: 0 };
  const names = async (filters: Partial<CamsUsersPredicate>) =>
    (await MockApi2.getCamsUsers({ ...page, name: 'Adams', ...filters })).data.map((u) => u.name);

  test('should list users holding any of the roles, with only those permissions', async () => {
    const { data } = await MockApi2.getCamsUsers({
      ...page,
      name: 'Adams',
      roles: [CamsRole.Auditor, CamsRole.SuperUser],
    });

    expect(data.map((u) => u.name)).toEqual(['Blair Adams', 'Emery Adams']);
    expect(data[0].permissions.map((p) => p.role)).toEqual([CamsRole.Auditor]);
  });

  test('should require the role and the scope on the same permission', async () => {
    // Blair Adams is an Auditor in Buffalo and a Trial Attorney in Manhattan.
    const inOffice = (office: string) => [
      { regionId: '2', officeCode: `USTP_CAMS_Region_2_Office_${office}` },
    ];
    const roles = [CamsRole.Auditor];

    expect(await names({ roles, scopes: inOffice('Buffalo') })).toEqual(['Blair Adams']);
    expect(await names({ roles, scopes: inOffice('Manhattan') })).toEqual([]);
  });
});

// A11y-test trigger, as for grants: the name 'fail' makes a list fail to load, so the load-error
// alerts can be seen (and axe-checked) without going offline, which also blocks the alert's icon.
describe('MockApi2 permissions load-failure trigger', () => {
  test('should fail to load CAMS users when the name filter is fail', async () => {
    await expect(MockApi2.getCamsUsers({ name: 'fail', limit: 20, offset: 0 })).rejects.toThrow();
  });

  test('should fail to load permission changes when the name filter is fail', async () => {
    await expect(
      MockApi2.getPermissionChanges({ name: 'fail', limit: 20, offset: 0 }),
    ).rejects.toThrow();
  });

  // Exact match, unlike the real name filter: a name that only contains 'fail', in any case,
  // still searches, so a real search is never mistaken for the trigger.
  test.each(['FAIL', 'Fail', 'failure'])(
    'should still search when the name filter is %s',
    async (name) => {
      await expect(MockApi2.getCamsUsers({ name, limit: 20, offset: 0 })).resolves.toBeDefined();
      await expect(
        MockApi2.getPermissionChanges({ name, limit: 20, offset: 0 }),
      ).resolves.toBeDefined();
    },
  );
});
