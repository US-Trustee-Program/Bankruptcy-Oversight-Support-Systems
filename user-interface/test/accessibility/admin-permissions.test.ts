import test, { expect, Page } from '@playwright/test';
import { ANALYZE_DELAY, createAxeBuilder, getUrl } from './test-constants';

async function expectNoViolations(page: Page) {
  await page.waitForTimeout(ANALYZE_DELAY);
  const accessibilityScanResults = await createAxeBuilder(page).analyze();
  expect(accessibilityScanResults.violations).toEqual([]);
}

/** Opens the ComboBox with this id and clicks the option with this value. */
async function pickComboOption(page: Page, comboBoxId: string, value: string) {
  await page.locator(`#${comboBoxId}-combo-box-input`).click();
  const option = page.locator(`#${comboBoxId}-item-list li[data-value="${value}"]`);
  await expect(option).toBeVisible();
  await option.click();
}

async function openAddPermissionModal(page: Page) {
  await page.locator('#cams-users-table [id^="add-permission-"]').first().click();
  await expect(page.getByTestId('modal-content-add-permission-modal')).toBeVisible();
}

test.describe('Administration > Permissions', () => {
  test.describe.configure({ retries: 0, mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await page.goto(getUrl('/admin/permissions/cams-users'));
    await expect(page.locator('#cams-users-table')).toBeVisible();
  });

  test('CAMS Users table should not have accessibility issues', async ({ page }) => {
    await expectNoViolations(page);
  });

  test('filtered empty state should not have accessibility issues', async ({ page }) => {
    await page.locator('#cams-users-name-filter').fill('no such user');
    await expect(page.locator('#cams-users-empty')).toBeVisible();

    await expectNoViolations(page);
  });

  // The fake API fails the load when the name filter is 'fail' (mock-api2.ts).
  test('load error should not have accessibility issues', async ({ page }) => {
    await page.locator('#cams-users-name-filter').fill('fail');
    await expect(page.locator('#cams-users-load-error')).toBeVisible();

    await expectNoViolations(page);
  });

  test('Add Permission modal should not have accessibility issues', async ({ page }) => {
    await openAddPermissionModal(page);

    await expectNoViolations(page);
  });

  test('Add Permission modal with the role list open should not have accessibility issues', async ({
    page,
  }) => {
    await openAddPermissionModal(page);
    await page.locator('#add-permission-modal-role-combo-box-input').click();
    await expect(page.locator('#add-permission-modal-role-item-list')).toBeVisible();

    await expectNoViolations(page);
  });

  test('Add Permission modal with a failed save should not have accessibility issues', async ({
    page,
  }) => {
    await openAddPermissionModal(page);
    // Wait for each list to close before moving on; otherwise typing can land in the open ComboBox.
    // Pick options by value, not position: Super User would remove the office field.
    const choices = [
      { field: 'role', value: 'TrialAttorney' },
      { field: 'office', value: 'USTP_CAMS_Region_2_Office_Manhattan' },
    ];
    for (const { field, value } of choices) {
      await pickComboOption(page, `add-permission-modal-${field}`, value);
      await expect(page.locator(`#add-permission-modal-${field}-item-list`)).toBeHidden();
    }
    // The fake API rejects any grant to this user (mock-api2.ts grantPermission), who is always
    // the first row in the CAMS Users table.
    const save = page.getByTestId('button-add-permission-modal-submit-button');
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.locator('#add-permission-modal-error')).toBeVisible();

    await expectNoViolations(page);
  });

  // CAMS-941 Slice 1.
  test('Remove Permission modal should not have accessibility issues', async ({ page }) => {
    await page.locator('#cams-users-table [id^="remove-permission-"]').first().click();
    await expect(page.getByTestId('modal-content-remove-permission-modal')).toBeVisible();

    await expectNoViolations(page);
  });

  test('Region and Offices selection and its pill should not have accessibility issues', async ({
    page,
  }) => {
    const filterId = 'cams-users-region-office-filter';
    await pickComboOption(page, filterId, 'all');
    await page.keyboard.press('Escape');
    await expect(page.locator(`#${filterId}-item-list`)).toBeHidden();

    await expect(page.locator('#cams-users-scope-pills')).toContainText('All Regions');
    await expect(page.locator(`#${filterId}-clear`)).toBeVisible();
    // The fake API's users with a national permission (mock-api2.ts): Devon and Emery Adams.
    await expect(page.getByTestId('cams-users-status')).toHaveText('2 CAMS Users');

    await expectNoViolations(page);
  });

  test('Roles selection and its pill beside a region pill should not have accessibility issues', async ({
    page,
  }) => {
    await pickComboOption(page, 'cams-users-region-office-filter', 'all');
    await page.keyboard.press('Escape');
    await expect(page.locator('#cams-users-region-office-filter-item-list')).toBeHidden();
    await pickComboOption(page, 'cams-users-role-filter', 'SuperUser');
    await page.keyboard.press('Escape');
    await expect(page.locator('#cams-users-role-filter-item-list')).toBeHidden();

    await expect(page.locator('#cams-users-scope-pills')).toContainText('All Regions');
    await expect(page.locator('#cams-users-role-pills')).toContainText('Super User');
    // The fake API's one Super User (mock-api2.ts): Emery Adams.
    await expect(page.getByTestId('cams-users-status')).toHaveText('1 CAMS User');

    await expectNoViolations(page);
  });
});

// CAMS-941 Slice 3.
test.describe('Administration > Permissions > Change History', () => {
  test.describe.configure({ retries: 0 });

  test.beforeEach(async ({ page }) => {
    await page.goto(getUrl('/admin/permissions/change-history'));
    await expect(page.locator('#change-history-table')).toBeVisible();
  });

  test('Change History table should not have accessibility issues', async ({ page }) => {
    await expectNoViolations(page);
  });

  // CAMS-941 Slice 4.
  test('filtered empty state should not have accessibility issues', async ({ page }) => {
    await page.locator('#change-history-name-filter').fill('no such user');
    await expect(page.locator('#change-history-empty')).toBeVisible();

    await expectNoViolations(page);
  });

  // The fake API fails the load when the name filter is 'fail' (mock-api2.ts).
  test('load error should not have accessibility issues', async ({ page }) => {
    await page.locator('#change-history-name-filter').fill('fail');
    await expect(page.locator('#change-history-load-error')).toBeVisible();

    await expectNoViolations(page);
  });

  // CAMS-941 Slice 5: a Region and Offices selection, its pill and the filter's Clear link, scanned
  // with the list closed and the filtered rows loaded.
  test('Region and Offices selection and its pill should not have accessibility issues', async ({
    page,
  }) => {
    const filterId = 'change-history-region-office-filter';
    await pickComboOption(page, filterId, 'all');
    await page.keyboard.press('Escape');
    await expect(page.locator(`#${filterId}-item-list`)).toBeHidden();

    await expect(page.locator('#change-history-scope-pills')).toContainText('All Regions');
    await expect(page.locator(`#${filterId}-clear`)).toBeVisible();
    // The fake API's national changes (mock-api2.ts): Devon Adams's replacement and grant, and
    // Emery Adams's Super User grant. The count proves the filtered rows have replaced the old ones.
    await expect(page.getByTestId('change-history-status')).toHaveText('3 permission changes');

    await expectNoViolations(page);
  });
});
