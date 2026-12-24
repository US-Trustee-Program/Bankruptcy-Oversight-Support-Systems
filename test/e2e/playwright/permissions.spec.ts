import { expect, Locator, Page, Response } from '@playwright/test';
import { test } from './fixture/urlQueryString';
import { logout } from './login/login-helpers';
import {
  CamsUserWithPermissions,
  NO_REGION,
  PermissionChange,
  UserRoleAssignment,
} from '../../../common/src/cams/user-access';
import { CamsRole, CamsRoleType } from '../../../common/src/cams/roles';
import { SUPERUSER_OKTA_USER_ID, SUPERUSER_OKTA_USER_NAME } from './superuser';
import { grantSuperUser, revokePermission } from './login/superuser-access';

const timeoutOption = { timeout: 60000 };

// Runs as the shared SuperUser account (playwright.config.ts, chromium-superuser). The CAMS users
// come from the real "USTP Cams Users" Okta group; the seed clears user-role-assignments each run.

// The users list, not a grant or removal: their paths also start with api/user-access/users.
function isUsersListResponse(response: Response) {
  return (
    response.request().method() === 'GET' &&
    response.url().includes('api/user-access/users') &&
    response.ok()
  );
}

async function openPermissions(page: Page): Promise<CamsUserWithPermissions[]> {
  await page.goto('/admin');
  await expect(
    page.locator('.admin-screen-navigation'),
    'the e2e user should hold Super User from superuser-setup',
  ).toBeVisible(timeoutOption);
  const permissionsLink = page.getByTestId('permissions-nav-link');
  await expect(
    permissionsLink,
    'cams-role-assignments must be on for the e2e SuperUser',
  ).toBeVisible(timeoutOption);

  const usersResponse = page.waitForResponse(isUsersListResponse, timeoutOption);
  await permissionsLink.click();
  const users = (await (await usersResponse).json()).data as CamsUserWithPermissions[];
  await expect(page.locator('#cams-users-table')).toBeVisible(timeoutOption);
  return users;
}

// Picks a role by value, not by position: an unscoped role such as Super User hides the Region and
// Office picker, which an office-scoped grant needs.
async function chooseRole(
  page: Page,
  role: CamsRoleType = CamsRole.TrialAttorney,
): Promise<string> {
  await page.locator('#add-permission-modal-role-combo-box-input').click();
  const option = page.locator(`#add-permission-modal-role-item-list li[data-value="${role}"]`);
  await expect(option).toBeVisible(timeoutOption);
  const label = (await option.textContent())?.trim() ?? '';
  await option.click();
  await expect(page.locator('#add-permission-modal-role-item-list')).toBeHidden();
  return label;
}

// Picks a real office, never the "All Regions" or "Region N - All Offices" wide-scope entries
// (always listed first; see toScopeOptions in AddPermissionModal.tsx), so the grant is scoped to
// one office as the test name promises.
async function chooseAnOffice(page: Page): Promise<{ regionId: string; officeName: string }> {
  await page.locator('#add-permission-modal-office-combo-box-input').click();
  const option = page
    .locator(
      '#add-permission-modal-office-item-list li[data-value]' +
        ':not([data-value="all"]):not([data-value^="region-"])',
    )
    .first();
  await expect(option).toBeVisible(timeoutOption);
  const label = (await option.textContent())?.trim() ?? '';
  await option.click();
  await expect(page.locator('#add-permission-modal-office-item-list')).toBeHidden();
  // Option labels read "Region <id> - <office name>" (scopeLabel in common/cams/user-access.ts).
  const match = label.match(/^Region (\S+) - (.+)$/);
  expect(match, `unexpected office option label: "${label}"`).not.toBeNull();
  const [, regionId, officeName] = match!;
  return { regionId, officeName };
}

// A user without permissions, so a retry grants to someone else instead of hitting a duplicate.
// The seed clears every assignment, so finding none means the seed did not run.
function userWithoutPermissions(users: CamsUserWithPermissions[]): CamsUserWithPermissions {
  const user = users.find((candidate) => candidate.permissions.length === 0);
  expect(user, 'the seed should leave CAMS users without permissions').toBeDefined();
  return user!;
}

/** Grants Trial Attorney in one office from the Add Permission modal and waits for the reload. */
async function grantTrialAttorneyInAnOffice(
  page: Page,
  user: CamsUserWithPermissions,
  // 200 means the user already held it, e.g. on a retry that grants the same user again.
  expectedStatuses: number[] = [201],
) {
  await page.locator(`#add-permission-${user.id}`).click();
  await expect(page.getByTestId('modal-content-add-permission-modal')).toBeVisible(timeoutOption);
  const roleLabel = await chooseRole(page);
  const { regionId, officeName } = await chooseAnOffice(page);

  const grantResponse = page.waitForResponse(
    (response) =>
      /\/api\/user-access\/users\/.+\/permissions\/.+/.test(response.url()) &&
      response.request().method() === 'PUT',
    timeoutOption,
  );
  const reloadResponse = page.waitForResponse(isUsersListResponse, timeoutOption);
  const save = page.getByTestId('button-add-permission-modal-submit-button');
  await expect(save).toBeEnabled();
  await save.click();

  const grant = await grantResponse;
  expect(expectedStatuses).toContain(grant.status());
  const { permission } = (await grant.json()).data as { permission: UserRoleAssignment };
  expect(permission).toEqual(expect.objectContaining({ userId: user.id, active: true }));
  await reloadResponse;
  await expect(page.getByTestId('modal-content-add-permission-modal')).toBeHidden(timeoutOption);

  return { permission, roleLabel, regionId, officeName };
}

/**
 * Grants a role with Region and Office left blank, stored as No Region (none/none), from the Add
 * Permission modal, and waits for the users list to reload.
 */
async function grantNoRegion(
  page: Page,
  user: CamsUserWithPermissions,
  role: CamsRoleType,
  // 200 means the user already held it.
  expectedStatus = 201,
) {
  await page.locator(`#add-permission-${user.id}`).click();
  await expect(page.getByTestId('modal-content-add-permission-modal')).toBeVisible(timeoutOption);
  const save = page.getByTestId('button-add-permission-modal-submit-button');
  await expect(save).toBeDisabled();
  const roleLabel = await chooseRole(page, role);
  await expect(page.locator('#add-permission-modal-office-combo-box-input')).toHaveValue('');

  const grantResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/permissions/${role}/${NO_REGION}/${NO_REGION}`) &&
      response.request().method() === 'PUT',
    timeoutOption,
  );
  const reloadResponse = page.waitForResponse(isUsersListResponse, timeoutOption);
  await expect(save).toBeEnabled();
  await save.click();

  const grant = await grantResponse;
  expect(grant.status()).toBe(expectedStatus);
  const { permission } = (await grant.json()).data as { permission: UserRoleAssignment };
  expect(permission).toEqual(
    expect.objectContaining({
      userId: user.id,
      role,
      regionId: NO_REGION,
      officeCode: NO_REGION,
      active: true,
    }),
  );
  await reloadResponse;
  await expect(page.getByTestId('modal-content-add-permission-modal')).toBeHidden(timeoutOption);

  return { permission, roleLabel };
}

/**
 * Removes a permission from the user's row through the Remove Permission modal. The confirmation
 * must contain `confirmation`, by default only its opening.
 */
async function removeFromRow(
  page: Page,
  user: CamsUserWithPermissions,
  permissionId: string,
  confirmation = `This will remove ${user.name}'s`,
) {
  await page.locator(`#remove-permission-${permissionId}`).click();
  await expect(page.getByTestId('modal-content-remove-permission-modal')).toBeVisible(
    timeoutOption,
  );
  await expect(page.getByTestId('modal-remove-permission-modal')).toContainText(confirmation);

  const removeResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/permissions/${encodeURIComponent(permissionId)}`) &&
      response.request().method() === 'DELETE',
    timeoutOption,
  );
  const reloadResponse = page.waitForResponse(isUsersListResponse, timeoutOption);
  await page.getByTestId('button-remove-permission-modal-submit-button').click();
  expect((await removeResponse).status()).toBe(204);
  await reloadResponse;

  await expect(page.getByTestId('modal-content-remove-permission-modal')).toBeHidden(timeoutOption);
}

/**
 * Reloads the CAMS Users tab and removes the permissions a test granted, so later tests and retries
 * still find users without permissions (the e2e Okta group is small). The reload drops any filter a
 * failed test left on, which could hide the permissions to remove.
 */
async function removeGranted(page: Page, user: CamsUserWithPermissions, permissionIds: string[]) {
  await openPermissions(page);
  for (const permissionId of permissionIds) await removeFromRow(page, user, permissionId);
}

/**
 * Runs a test body that grants permissions to one user, then removes every permission id the body
 * pushed onto `granted`, even when the body fails. A failure in the body is the one reported; a
 * failed cleanup fails the test only when the body passed.
 */
async function removingGrants(
  page: Page,
  user: CamsUserWithPermissions,
  body: (granted: string[]) => Promise<void>,
) {
  const granted: string[] = [];
  let failure: unknown;
  try {
    await body(granted);
  } catch (error) {
    failure = error;
  }
  try {
    if (granted.length) await removeGranted(page, user, granted);
  } catch (cleanupError) {
    if (failure === undefined) throw cleanupError;
  }
  if (failure !== undefined) throw failure;
}

/** Picks an option in a multi-select filter, then closes its list, which can cover the pills. */
async function chooseFilterOption(page: Page, filterId: string, value: string) {
  await page.locator(`#${filterId}-combo-box-input`).click();
  await page.locator(`#${filterId}-item-list li[data-value="${value}"]`).click();
  await page.keyboard.press('Escape');
}

/** The users returned once `change` makes the list reload with exactly these filters (null: none). */
async function usersFilteredBy(
  page: Page,
  filters: { scopes: string | null; roles: string | null },
  change: () => Promise<void>,
): Promise<CamsUserWithPermissions[]> {
  const filtered = page.waitForResponse((response) => {
    const { searchParams } = new URL(response.url());
    return (
      isUsersListResponse(response) &&
      searchParams.get('scopes') === filters.scopes &&
      searchParams.get('roles') === filters.roles
    );
  }, timeoutOption);
  await change();
  return (await (await filtered).json()).data as CamsUserWithPermissions[];
}

/** Opens the Change History tab and returns the changes it loaded, newest first. */
async function openChangeHistory(page: Page): Promise<PermissionChange[]> {
  const changesResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      response.url().includes('api/user-access/changes') &&
      response.ok(),
    timeoutOption,
  );
  await page.locator('#permissions-tabs').getByRole('link', { name: 'Change History' }).click();
  return (await (await changesResponse).json()).data as PermissionChange[];
}

/**
 * The user's newest `count` changes on Change History. Tests reuse a user once an earlier test has
 * removed their permissions, so older changes for the user may come from that test.
 */
async function newestChangesFor(page: Page, user: CamsUserWithPermissions, count: number) {
  const changes = await openChangeHistory(page);
  return changes.filter((change) => change.userId === user.id).slice(0, count);
}

// One row per permission (a user with none has one row); this column's cell in each of the user's
// rows. Compare with useInnerText, which leaves out the labels the stacked layout shows.
function permissionCells(page: Page, userId: string, column: 'role' | 'region' | 'office') {
  return page
    .locator(`[data-testid="cams-user-row-${userId}"], [data-testid^="cams-user-row-${userId}-"]`)
    .locator(`.col-${column}`);
}

// The text a sighted user sees in each cell: screen-reader-only text and the stacked-layout label
// are left out.
function visibleCellText(cells: Locator) {
  return cells.evaluateAll((elements) =>
    elements.map((element) => {
      const copy = element.cloneNode(true) as HTMLElement;
      copy
        .querySelectorAll('.usa-sr-only, .cams-table__cell-label')
        .forEach((node) => node.remove());
      return copy.textContent?.trim() ?? '';
    }),
  );
}

test.describe('Administration > Permissions', () => {
  let users: CamsUserWithPermissions[];

  test.beforeEach(async ({ page }) => {
    users = await openPermissions(page);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test('lists the CAMS users from Okta', async ({ page }) => {
    expect(users.length).toBeGreaterThan(0);
    await expect(page.locator('#cams-users-count')).toContainText('CAMS User');
    await expect(page.getByTestId(`cams-user-row-${users[0].id}`)).toContainText(users[0].name);
  });

  test("grants a role in an office and shows it in the user's row", async ({ page }) => {
    const user = userWithoutPermissions(users);
    const { roleLabel, regionId, officeName } = await grantTrialAttorneyInAnOffice(page, user);

    await expect(
      page.getByText(
        `New permission successfully added to ${user.name}: ${roleLabel}, Region ${regionId} - ${officeName}.`,
      ),
    ).toBeVisible(timeoutOption);
    const innerText = { useInnerText: true };
    await expect(permissionCells(page, user.id, 'role')).toHaveText([roleLabel], innerText);
    await expect(permissionCells(page, user.id, 'region')).toHaveText([regionId], innerText);
    await expect(permissionCells(page, user.id, 'office')).toHaveText([officeName], innerText);
  });

  // CAMS-943 Slice 1: "A role granted with Region/Office blank is stored as \"No Region\"". The
  // grant is the user's newest change. Retry-safe: a retry picks a user who still has no
  // permissions.
  test('grants a role with Region and Office blank as No Region, shown with no region or office', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    const { permission, roleLabel } = await grantNoRegion(page, user, CamsRole.TrusteeAdmin);

    const innerText = { useInnerText: true };
    await expect(permissionCells(page, user.id, 'role')).toHaveText([roleLabel], innerText);
    // The Region cell looks blank; "No Region" is screen-reader-only text, checked on its own.
    await expect
      .poll(() => visibleCellText(permissionCells(page, user.id, 'region')))
      .toEqual(['']);
    await expect(permissionCells(page, user.id, 'region').locator('.usa-sr-only')).toHaveText([
      'No Region',
    ]);
    await expect(permissionCells(page, user.id, 'office')).toHaveText([''], innerText);

    const [newest] = await newestChangesFor(page, user, 1);
    expect(newest).toEqual(
      expect.objectContaining({
        kind: 'granted',
        assignmentId: permission.id,
        userId: user.id,
        previous: null,
        next: { role: CamsRole.TrusteeAdmin, regionId: NO_REGION, officeCode: NO_REGION },
      }),
    );
    const row = page.getByTestId(`change-row-${newest.auditId}`);
    await expect(row.locator('.col-new')).toHaveText(roleLabel, {
      ...innerText,
      timeout: timeoutOption.timeout,
    });
  });

  // CAMS-941 Slice 1.
  test("removes a permission and the user's row no longer shows it", async ({ page }) => {
    const user = userWithoutPermissions(users);
    const { permission } = await grantTrialAttorneyInAnOffice(page, user);

    await removeFromRow(page, user, permission.id);

    await expect(page.getByText(`Permission successfully removed from ${user.name}.`)).toBeVisible(
      timeoutOption,
    );
    await expect(permissionCells(page, user.id, 'role')).toHaveText([''], { useInnerText: true });
    await expect(page.locator(`#add-permission-${user.id}`)).toBeFocused();
  });

  // CAMS-943 Slice 2: "Removing a No Region permission names only the role in the confirmation" and
  // "A removed No Region permission no longer gives the role". That the user's next session has no
  // roles is proven by unit tests: removePermission clears cached sessions (user-access.test.ts)
  // and sessionAccessFrom gives no roles without permissions (session-access.test.ts). Retry-safe
  // like the tests around it: a retry picks a user who still has no permissions.
  test('removes a No Region permission, naming only the role, and Change History shows the role alone', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    await removingGrants(page, user, async (granted) => {
      const { permission, roleLabel } = await grantNoRegion(page, user, CamsRole.TrusteeAdmin);
      granted.push(permission.id);

      // Ending at "permissions." proves there is no "for <scope>" clause.
      await removeFromRow(
        page,
        user,
        permission.id,
        `This will remove ${user.name}'s ${roleLabel} permissions.`,
      );
      granted.length = 0;

      await expect(
        page.getByText(`Permission successfully removed from ${user.name}.`),
      ).toBeVisible(timeoutOption);
      const innerText = { useInnerText: true };
      await expect(permissionCells(page, user.id, 'role')).toHaveText([''], innerText);

      const [removal] = await newestChangesFor(page, user, 1);
      expect(removal).toEqual(
        expect.objectContaining({
          kind: 'removed',
          assignmentId: permission.id,
          userId: user.id,
          previous: { role: CamsRole.TrusteeAdmin, regionId: NO_REGION, officeCode: NO_REGION },
          next: null,
          performedBy: SUPERUSER_OKTA_USER_ID,
        }),
      );
      const row = page.getByTestId(`change-row-${removal.auditId}`);
      await expect(row.locator('.col-previous')).toHaveText(roleLabel, {
        ...innerText,
        timeout: timeoutOption.timeout,
      });
      await expect(row.locator('.col-new')).toContainText('(none)', innerText);
    });
  });

  // CAMS-943 Slice 3: "Granting a role with a scope keeps the same role with No Region", for one
  // office. Region-wide and All Regions grants, and the session offices, are covered by unit tests
  // (user-access.test.ts "should not replace a No Region permission when granting ...",
  // session-access.test.ts "No Region alongside ..."). Retry-safe: a retry picks another user.
  test('keeps a No Region permission when granting the same role in an office', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    await removingGrants(page, user, async (granted) => {
      const noRegion = await grantNoRegion(page, user, CamsRole.TrialAttorney);
      granted.push(noRegion.permission.id);
      const office = await grantTrialAttorneyInAnOffice(page, user);
      granted.push(office.permission.id);

      // No "replacing ..." clause: the grant took nothing away.
      await expect(
        page.getByText(
          `New permission successfully added to ${user.name}: ${office.roleLabel}, Region ${office.regionId} - ${office.officeName}.`,
          { exact: true },
        ),
      ).toBeVisible(timeoutOption);
      await expect(permissionCells(page, user.id, 'role')).toHaveText(
        [office.roleLabel, office.roleLabel],
        { useInnerText: true },
      );
      await expect
        .poll(async () => (await visibleCellText(permissionCells(page, user.id, 'office'))).sort())
        .toEqual(['', office.officeName].sort());

      // An earlier test may have used this user too, so only their newest changes are this test's.
      const changes = await newestChangesFor(page, user, 2);
      expect(changes).toEqual([
        expect.objectContaining({ kind: 'granted', assignmentId: office.permission.id }),
        expect.objectContaining({ kind: 'granted', assignmentId: noRegion.permission.id }),
      ]);
    });
  });

  // CAMS-943 Slice 3: "Granting No Region keeps the same role held with a scope". That the
  // session offices stay that office is proven in session-access.test.ts ("No Region alongside one
  // office for the same role, keeping the office").
  test('keeps an office permission when granting the same role with No Region', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    await removingGrants(page, user, async (granted) => {
      const office = await grantTrialAttorneyInAnOffice(page, user);
      granted.push(office.permission.id);
      const noRegion = await grantNoRegion(page, user, CamsRole.TrialAttorney);
      granted.push(noRegion.permission.id);

      await expect(
        page.getByText(
          `New permission successfully added to ${user.name}: ${noRegion.roleLabel}, No Region.`,
          { exact: true },
        ),
      ).toBeVisible(timeoutOption);
      await expect
        .poll(async () => (await visibleCellText(permissionCells(page, user.id, 'office'))).sort())
        .toEqual(['', office.officeName].sort());

      // An earlier test may have used this user too, so only their newest changes are this test's.
      const changes = await newestChangesFor(page, user, 2);
      expect(changes).toEqual([
        expect.objectContaining({ kind: 'granted', assignmentId: noRegion.permission.id }),
        expect.objectContaining({ kind: 'granted', assignmentId: office.permission.id }),
      ]);
    });
  });

  // CAMS-943 Slice 3: "Granting No Region again changes nothing".
  test('changes nothing when granting a No Region permission the user already holds', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    await removingGrants(page, user, async (granted) => {
      const first = await grantNoRegion(page, user, CamsRole.TrusteeAdmin);
      granted.push(first.permission.id);
      const again = await grantNoRegion(page, user, CamsRole.TrusteeAdmin, 200);

      expect(again.permission.id).toBe(first.permission.id);
      await expect(permissionCells(page, user.id, 'role')).toHaveText([first.roleLabel], {
        useInnerText: true,
      });
      // The newest change is still the first grant: the repeat grant added none.
      const changes = await newestChangesFor(page, user, 1);
      expect(changes).toEqual([
        expect.objectContaining({ kind: 'granted', assignmentId: first.permission.id }),
      ]);
    });
  });

  // The table's container query (CamsUsers.scss) picks which Add Permission a user with several
  // rows shows; jsdom can't evaluate it, so only a browser can test the layouts. Retry-safe like
  // the tests around it: a retry picks a user who still has no permissions.
  test('shows Add Permission after the last row when stacked and on the first row in columns', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    const listed = page.waitForResponse(isUsersListResponse, timeoutOption);
    const { permission } = await grantTrialAttorneyInAnOffice(page, user);

    // Two more roles in the same office, straight to the API with the page's own credentials, so
    // the user has three rows and a removal leaves two.
    const listResponse = await listed;
    const { authorization } = await listResponse.request().allHeaders();
    const usersUrl = new URL(listResponse.url());
    for (const role of [CamsRole.Auditor, CamsRole.Paralegal]) {
      const path = [user.id, 'permissions', role, permission.regionId, permission.officeCode]
        .map((segment) => encodeURIComponent(segment ?? ''))
        .join('/');
      const granted = await page.request.put(`${usersUrl.origin}${usersUrl.pathname}/${path}`, {
        headers: { authorization },
        data: {},
      });
      expect(granted.status()).toBe(201);
    }

    const firstRowAdd = page.locator(`#add-permission-${user.id}`);
    const lastRowAdd = page.locator(`#add-permission-${user.id}-last`);

    // Narrower than $cams-users-columns-min-width: the rows stack.
    await page.setViewportSize({ width: 480, height: 900 });
    await openPermissions(page);
    await expect(lastRowAdd).toBeVisible(timeoutOption);
    await expect(firstRowAdd).toBeHidden();

    // After a removal, focus lands on the Add Permission this layout shows.
    await removeFromRow(page, user, permission.id);
    await expect(lastRowAdd).toBeFocused();

    // Wide enough for columns (the admin side menu takes part of the viewport).
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(firstRowAdd).toBeVisible();
    await expect(lastRowAdd).toBeHidden();
  });

  // CAMS-941 Slice 3: "A change appears right away". Tests run one at a time (workers: 1), so the
  // removal is the newest change. Retry-safe: a retry picks a user who still has no permissions and
  // checks only that user's rows, never a row count.
  test('shows a removal first on Change History, with its grant below it', async ({ page }) => {
    const user = userWithoutPermissions(users);
    const { permission, regionId, officeName } = await grantTrialAttorneyInAnOffice(page, user);
    await removeFromRow(page, user, permission.id);

    const changesResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response.url().includes('api/user-access/changes') &&
        response.ok(),
      timeoutOption,
    );
    await page.locator('#permissions-tabs').getByRole('link', { name: 'Change History' }).click();
    const changes = (await (await changesResponse).json()).data as PermissionChange[];

    const [removal, grant] = changes;
    const snapshot = {
      role: CamsRole.TrialAttorney,
      regionId: permission.regionId,
      officeCode: permission.officeCode,
    };
    expect(removal).toEqual(
      expect.objectContaining({
        kind: 'removed',
        assignmentId: permission.id,
        userId: user.id,
        previous: snapshot,
        next: null,
        performedBy: SUPERUSER_OKTA_USER_ID,
      }),
    );
    expect(grant).toEqual(
      expect.objectContaining({
        kind: 'granted',
        assignmentId: permission.id,
        userId: user.id,
        previous: null,
        next: snapshot,
      }),
    );

    // The screen shows the same two rows, in that order, at the top of the table.
    const rows = page.locator('#change-history-table .cams-table__body .cams-table__row');
    await expect(rows.first()).toHaveAttribute('data-testid', `change-row-${removal.auditId}`, {
      timeout: timeoutOption.timeout,
    });
    await expect(rows.nth(1)).toHaveAttribute('data-testid', `change-row-${grant.auditId}`);
    const scope = `Trial Attorney, Region ${regionId} - ${officeName}`;
    const cell = (row: number, column: string) => rows.nth(row).locator(`.col-${column}`);
    const innerText = { useInnerText: true };
    await expect(cell(0, 'user')).toContainText(user.name, innerText);
    await expect(cell(0, 'previous')).toContainText(scope, innerText);
    await expect(cell(0, 'new')).toContainText('(none)', innerText);
    await expect(cell(0, 'changed-by')).toContainText(removal.performedByName, innerText);
    await expect(cell(1, 'previous')).toContainText('(none)', innerText);
    await expect(cell(1, 'new')).toContainText(scope, innerText);
  });

  // CAMS-941 Slice 4: "Filter by CAMS User Name as you type". Filters by the affected user's name and
  // checks every returned row is theirs. That the filter ignores the Super User who made a change is
  // proven in backend/lib/use-cases/user-access/user-access.test.ts ("filtered by name"). Retry-safe
  // like Slice 3: a retry picks a user who still has no permissions. Filters on the full name to make
  // a match on another Okta user unlikely; matching is by substring, so a name that contains this one
  // would still match.
  test("filters Change History to the affected user's changes by name", async ({ page }) => {
    const user = userWithoutPermissions(users);
    const { permission } = await grantTrialAttorneyInAnOffice(page, user);
    await removeFromRow(page, user, permission.id);

    const isChangesResponse = (response: Response) =>
      response.request().method() === 'GET' &&
      response.url().includes('api/user-access/changes') &&
      response.ok();
    const unfiltered = page.waitForResponse(isChangesResponse, timeoutOption);
    await page.locator('#permissions-tabs').getByRole('link', { name: 'Change History' }).click();
    await unfiltered;
    await expect(page.locator('#change-history-table')).toBeVisible(timeoutOption);

    // Only the filtered response counts: the name is applied after the debounce.
    const filtered = page.waitForResponse(
      (response) =>
        isChangesResponse(response) &&
        new URL(response.url()).searchParams.get('name') === user.name,
      timeoutOption,
    );
    await page.locator('#change-history-name-filter').fill(user.name);
    const changes = (await (await filtered).json()).data as PermissionChange[];

    expect(changes.length).toBeGreaterThanOrEqual(2);
    expect(changes.map((change) => change.userId)).toEqual(changes.map(() => user.id));
    const [removal, grant] = changes;
    expect(removal).toEqual(
      expect.objectContaining({
        kind: 'removed',
        assignmentId: permission.id,
        performedBy: SUPERUSER_OKTA_USER_ID,
      }),
    );
    expect(grant).toEqual(
      expect.objectContaining({ kind: 'granted', assignmentId: permission.id }),
    );

    // The table shows that response: the removal and its grant on top, and only this user.
    const rows = page.locator('#change-history-table .cams-table__body .cams-table__row');
    await expect(rows.first()).toHaveAttribute('data-testid', `change-row-${removal.auditId}`, {
      timeout: timeoutOption.timeout,
    });
    await expect(rows.nth(1)).toHaveAttribute('data-testid', `change-row-${grant.auditId}`);
    const userCells = await rows.locator('.col-user').allInnerTexts();
    expect(userCells).toHaveLength(changes.length);
    for (const text of userCells) expect(text).toContain(user.name);
  });

  // CAMS-942 Slice 1: "Choosing an office matches only permissions for exactly that office" and
  // "Clearing the region and office filter". The No Region permission is the one that must hide.
  test('filters CAMS Users by office, showing only matching permissions', async ({ page }) => {
    const user = userWithoutPermissions(users);
    await removingGrants(page, user, async (granted) => {
      const { permission, regionId, officeName } = await grantTrialAttorneyInAnOffice(page, user);
      granted.push(permission.id);
      const { permission: noRegion } = await grantNoRegion(page, user, CamsRole.Paralegal);
      granted.push(noRegion.id);

      const scopes = `${permission.regionId}:${permission.officeCode}`;
      const filtered = page.waitForResponse(
        (response) =>
          isUsersListResponse(response) &&
          new URL(response.url()).searchParams.get('scopes') === scopes,
        timeoutOption,
      );
      await page.locator('#cams-users-region-office-filter-combo-box-input').click();
      await page
        .locator(
          `#cams-users-region-office-filter-item-list li[data-value="${permission.officeCode}"]`,
        )
        .click();
      const matching = (await (await filtered).json()).data as CamsUserWithPermissions[];

      expect(matching.map((match) => match.id)).toContain(user.id);
      for (const match of matching) {
        for (const held of match.permissions) {
          expect(held.officeCode, `permission ${held.id}`).toBe(permission.officeCode);
        }
      }
      const pills = page.locator('#cams-users-scope-pills');
      await expect(pills).toContainText(`Region ${regionId} - ${officeName}`);
      await expect(page.locator(`#remove-permission-${permission.id}`)).toBeVisible(timeoutOption);
      await expect(page.locator(`#remove-permission-${noRegion.id}`)).toBeHidden();

      const cleared = page.waitForResponse(
        (response) =>
          isUsersListResponse(response) && !new URL(response.url()).searchParams.has('scopes'),
        timeoutOption,
      );
      // The multi-select list stays open after a choice and can cover the pill.
      await page.keyboard.press('Escape');
      await pills.getByRole('button').click();
      await cleared;
      await expect(pills).toBeHidden();
      await expect(page.locator(`#remove-permission-${noRegion.id}`)).toBeVisible(timeoutOption);
    });
  });

  // CAMS-942 Slice 2: "Role and region filters must match on the same permission". The user holds
  // Trial Attorney in an office and Paralegal with No Region, so Paralegal in that office must not
  // list them. No total counts: other users' permissions can vary.
  test('filters CAMS Users by role and office on the same permission', async ({ page }) => {
    const user = userWithoutPermissions(users);
    await removingGrants(page, user, async (granted) => {
      const { permission } = await grantTrialAttorneyInAnOffice(page, user);
      granted.push(permission.id);
      const { permission: noRegion } = await grantNoRegion(page, user, CamsRole.Paralegal);
      granted.push(noRegion.id);
      const scopes = `${permission.regionId}:${permission.officeCode}`;
      const inOffice = page.locator(`#remove-permission-${permission.id}`);
      const withNoRegion = page.locator(`#remove-permission-${noRegion.id}`);

      await usersFilteredBy(page, { scopes, roles: null }, () =>
        chooseFilterOption(page, 'cams-users-region-office-filter', permission.officeCode!),
      );
      const trialAttorneys = await usersFilteredBy(
        page,
        { scopes, roles: CamsRole.TrialAttorney },
        () => chooseFilterOption(page, 'cams-users-role-filter', CamsRole.TrialAttorney),
      );
      expect(
        trialAttorneys.find((match) => match.id === user.id)?.permissions.map((held) => held.id),
      ).toEqual([permission.id]);
      await expect(inOffice).toBeVisible(timeoutOption);
      await expect(withNoRegion).toBeHidden();

      const rolePills = page.locator('#cams-users-role-pills');
      await usersFilteredBy(page, { scopes, roles: null }, () =>
        rolePills.getByRole('button').click(),
      );
      const paralegals = await usersFilteredBy(page, { scopes, roles: CamsRole.Paralegal }, () =>
        chooseFilterOption(page, 'cams-users-role-filter', CamsRole.Paralegal),
      );
      expect(paralegals.map((match) => match.id)).not.toContain(user.id);
      await expect(rolePills).toContainText('Paralegal');
      await expect(page.getByTestId(`cams-user-row-${user.id}`)).toBeHidden();

      // Without the office, the role alone finds the No Region permission.
      await usersFilteredBy(page, { scopes: null, roles: CamsRole.Paralegal }, () =>
        page.locator('#cams-users-scope-pills').getByRole('button').click(),
      );
      await expect(withNoRegion).toBeVisible(timeoutOption);
      await expect(inOffice).toBeHidden();
    });
  });

  // CAMS-941 Slice 5: "Filter by Region and Offices" and "Removing a pill or choosing Clear removes
  // the filter". Grants in one office, then filters by that office: every returned change has that
  // office on its Previous or New side. Which changes a region or All Regions matches, and the
  // replacement lookup, are proven in the backend repository and use-case tests. Retry-safe like
  // Slice 3: a retry picks a user who still has no permissions; the removal is the cleanup.
  test('filters Change History by Region and Offices and clears it with the pill', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    const { permission, regionId, officeName } = await grantTrialAttorneyInAnOffice(page, user);
    await removeFromRow(page, user, permission.id);

    const isChangesResponse = (response: Response) =>
      response.request().method() === 'GET' &&
      response.url().includes('api/user-access/changes') &&
      response.ok();
    const unfiltered = page.waitForResponse(isChangesResponse, timeoutOption);
    await page.locator('#permissions-tabs').getByRole('link', { name: 'Change History' }).click();
    await unfiltered;
    await expect(page.locator('#change-history-table')).toBeVisible(timeoutOption);

    // Only the response for this office counts.
    const scopes = `${permission.regionId}:${permission.officeCode}`;
    const filtered = page.waitForResponse(
      (response) =>
        isChangesResponse(response) &&
        new URL(response.url()).searchParams.get('scopes') === scopes,
      timeoutOption,
    );
    await page.locator('#change-history-region-office-filter-combo-box-input').click();
    await page
      .locator(
        `#change-history-region-office-filter-item-list li[data-value="${permission.officeCode}"]`,
      )
      .click();
    const changes = (await (await filtered).json()).data as PermissionChange[];

    const pills = page.locator('#change-history-scope-pills');
    await expect(pills).toContainText(`Region ${regionId} - ${officeName}`);
    expect(changes.length).toBeGreaterThanOrEqual(2);
    for (const change of changes) {
      const offices = [change.previous?.officeCode, change.next?.officeCode];
      expect(offices, `change ${change.auditId}`).toContain(permission.officeCode);
    }
    // Other changes in this office (another user, a parallel run) may be newer, so find this test's
    // removal and grant by assignment rather than by position; newest first puts the removal ahead.
    const indexOf = (kind: PermissionChange['kind']) =>
      changes.findIndex((change) => change.kind === kind && change.assignmentId === permission.id);
    const removalIndex = indexOf('removed');
    const grantIndex = indexOf('granted');
    expect(removalIndex, 'removal in the filtered changes').toBeGreaterThanOrEqual(0);
    expect(grantIndex, 'grant in the filtered changes').toBeGreaterThan(removalIndex);
    const removal = changes[removalIndex];
    await expect(page.getByTestId(`change-row-${removal.auditId}`)).toBeVisible(timeoutOption);

    // Removing the pill reloads every change.
    const cleared = page.waitForResponse(
      (response) =>
        isChangesResponse(response) && !new URL(response.url()).searchParams.has('scopes'),
      timeoutOption,
    );
    await pills.getByRole('button').click();
    await cleared;
    await expect(pills).toBeHidden();
    await expect(
      page.locator('#change-history-region-office-filter-combo-box-input'),
    ).toBeFocused();
  });

  // CAMS-943 Slice 4: "The Region and Offices filter offers No Region" and "Filtering by No Region
  // keeps only changes to No Region permissions". One user holds Trial Attorney with No Region and
  // in an office (Slice 3), so the filter must keep the first grant and leave out the second. Two
  // users would work as well, but the e2e Okta group has few without permissions.
  test('filters Change History by No Region, leaving out changes in an office', async ({
    page,
  }) => {
    const user = userWithoutPermissions(users);
    await removingGrants(page, user, async (granted) => {
      const noRegion = await grantNoRegion(page, user, CamsRole.TrialAttorney);
      granted.push(noRegion.permission.id);
      const office = await grantTrialAttorneyInAnOffice(page, user);
      granted.push(office.permission.id);

      await openChangeHistory(page);
      await expect(page.locator('#change-history-table')).toBeVisible(timeoutOption);
      const filtered = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          response.url().includes('api/user-access/changes') &&
          response.ok() &&
          new URL(response.url()).searchParams.get('scopes') === `${NO_REGION}:${NO_REGION}`,
        timeoutOption,
      );
      await page.locator('#change-history-region-office-filter-combo-box-input').click();
      const options = page.locator('#change-history-region-office-filter-item-list li[data-value]');
      await expect(options.nth(1)).toHaveText('No Region', timeoutOption);
      await options.nth(1).click();
      const changes = (await (await filtered).json()).data as PermissionChange[];

      await expect(page.locator('#change-history-scope-pills')).toContainText('No Region');
      for (const change of changes) {
        const scopes = [change.previous, change.next].filter(Boolean);
        expect(
          scopes.some((scope) => scope!.regionId === NO_REGION && scope!.officeCode === NO_REGION),
          `change ${change.auditId}`,
        ).toBe(true);
      }
      const noRegionGrant = changes.find(
        (change) => change.kind === 'granted' && change.assignmentId === noRegion.permission.id,
      );
      expect(noRegionGrant, 'the No Region grant in the filtered changes').toBeDefined();
      await expect(page.getByTestId(`change-row-${noRegionGrant!.auditId}`)).toBeVisible(
        timeoutOption,
      );
      expect(changes.map((change) => change.assignmentId)).not.toContain(office.permission.id);
    });
  });

  // CAMS-941 Slice 2.
  test('offers removal of your own permissions except Super User, which the API refuses', async ({
    page,
  }) => {
    // Filter to the signed-in account, which may not be on the first page. Only the filtered
    // response counts: an unfiltered reload would not prove the account is listed. Okta may list
    // the account as "E2E Test" or "Test, E2E", so filter on the part both contain and match by id.
    const nameFilter = 'E2E';
    const filtered = page.waitForResponse(
      (response) =>
        isUsersListResponse(response) &&
        new URL(response.url()).searchParams.get('name') === nameFilter,
      timeoutOption,
    );
    await page.locator('#cams-users-name-filter').fill(nameFilter);
    const filteredResponse = await filtered;
    const listed = ((await filteredResponse.json()).data as CamsUserWithPermissions[]).find(
      (candidate) => candidate.id === SUPERUSER_OKTA_USER_ID,
    );
    // The account must be in the Okta CAMS users group (USTP Cams Users) to be listed at all; the
    // Super User grant in Mongo alone does not list it (CI run 46029550302 failed this way).
    expect(listed, 'the e2e account should be in the Okta CAMS users group').toBeDefined();
    const self = listed!;
    const superUserPermission = self.permissions.find((p) => p.role === CamsRole.SuperUser);
    expect(superUserPermission, 'the e2e account should hold Super User').toBeDefined();

    // A throwaway permission the account may remove itself; 200 covers a retry after a failed
    // cleanup. The finally block removes it in Mongo if the test stops before the API does.
    const { permission, roleLabel } = await grantTrialAttorneyInAnOffice(page, self, [200, 201]);
    const { authorization } = await filteredResponse.request().allHeaders();
    const usersUrl = new URL(filteredResponse.url());
    const removeOwn = (permissionId: string) =>
      page.request.delete(
        `${usersUrl.origin}${usersUrl.pathname}/${encodeURIComponent(self.id)}/permissions/` +
          encodeURIComponent(permissionId),
        { headers: { authorization } },
      );
    try {
      // The account's rows are on screen, so the absent Remove button below means something.
      await expect(permissionCells(page, self.id, 'role')).toContainText([roleLabel], {
        useInnerText: true,
      });
      await expect(page.locator(`#remove-permission-${permission.id}`)).toBeVisible();
      await expect(page.locator(`#remove-permission-${superUserPermission!.id}`)).toHaveCount(0);
      await expect(page.locator(`#add-permission-${self.id}`)).toBeEnabled();

      // Send the Super User removal straight to the API with the page's own credentials.
      const refused = await removeOwn(superUserPermission!.id);
      expect(refused.status()).toBe(400);
      expect(await refused.json()).toEqual(
        expect.objectContaining({
          message: 'You cannot remove your own Super User permission.',
          status: 400,
        }),
      );

      // Nothing was written: the Super User permission is still active.
      const reread = await page.request.get(filteredResponse.url(), { headers: { authorization } });
      expect(reread.ok()).toBe(true);
      const after = ((await reread.json()).data as CamsUserWithPermissions[]).find(
        (candidate) => candidate.id === self.id,
      );
      expect(after?.permissions.map((p) => p.id)).toContain(superUserPermission!.id);

      // The account's other permissions it may remove.
      expect((await removeOwn(permission.id)).status()).toBe(204);
      const afterRemoval = await page.request.get(filteredResponse.url(), {
        headers: { authorization },
      });
      expect(afterRemoval.ok()).toBe(true);
      const removed = ((await afterRemoval.json()).data as CamsUserWithPermissions[]).find(
        (candidate) => candidate.id === self.id,
      );
      expect(removed?.permissions.map((p) => p.id)).not.toContain(permission.id);
    } finally {
      try {
        await revokePermission(self.id, permission.id);
      } finally {
        // A broken guard would have taken the shared account's Super User, failing every later
        // test in the run; put it back (a no-op while it is still held).
        await grantSuperUser(SUPERUSER_OKTA_USER_ID, SUPERUSER_OKTA_USER_NAME);
      }
    }
  });
});
