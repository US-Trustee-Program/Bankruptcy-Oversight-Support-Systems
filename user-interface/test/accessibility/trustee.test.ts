import test, { expect } from '@playwright/test';
import { ANALYZE_DELAY, createAxeBuilder, getUrl } from './test-constants';
import { openFirstTrusteeProfileInNewTab } from './trustee-common';

test.describe('Trustees', () => {
  test.describe.configure({ retries: 0, mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await page.goto(getUrl('/trustees'));
    await page.waitForSelector('[data-testid="trustees-table"]', { state: 'visible' });
  });

  test('trustees list should not have accessibility issues', async ({ page }) => {
    const accessibilityScanResults = await createAxeBuilder(page).analyze();
    expect(accessibilityScanResults.violations).toEqual([]);
  });

  test('trustees list should not have accessibility issues after sorting descending', async ({
    page,
  }) => {
    await page.getByRole('columnheader', { name: /name/i }).click();
    await page.waitForSelector('[data-testid="trustees-table"]', { state: 'visible' });
    const accessibilityScanResults = await createAxeBuilder(page).analyze();
    expect(accessibilityScanResults.violations).toEqual([]);
  });

  test('trustee profile should not have accessibility issues', async ({ page, context }) => {
    const trusteeProfilePage = await openFirstTrusteeProfileInNewTab(page, context);

    await trusteeProfilePage.waitForTimeout(ANALYZE_DELAY);
    const accessibilityScanResults = await createAxeBuilder(trusteeProfilePage).analyze();
    expect(accessibilityScanResults.violations).toEqual([]);
  });

  test('public contact form with Office and Fax numbers should not have accessibility issues', async ({
    page,
    context,
  }) => {
    const trusteeProfilePage = await openFirstTrusteeProfileInNewTab(page, context);
    await trusteeProfilePage.getByRole('button', { name: /edit trustee public overview/i }).click();

    await trusteeProfilePage.getByRole('button', { name: /add another phone/i }).click();
    await trusteeProfilePage.getByLabel('Phone number for entry 2').fill('202-555-0101');
    await trusteeProfilePage.waitForTimeout(ANALYZE_DELAY);
    const formScanResults = await createAxeBuilder(trusteeProfilePage).analyze();
    expect(formScanResults.violations).toEqual([]);

    // The mock trustee has no first or last name. Fill them in so only the phone list has an error.
    await trusteeProfilePage.getByTestId('trustee-first-name').fill('Test');
    await trusteeProfilePage.getByTestId('trustee-last-name').fill('Trustee');
    await trusteeProfilePage.getByLabel('Phone type for entry 1').selectOption('fax');
    await trusteeProfilePage.getByRole('button', { name: /save/i }).click();
    await expect(trusteeProfilePage.getByRole('alert')).toContainText(
      'Only one Fax number is allowed',
    );
    await trusteeProfilePage.waitForTimeout(ANALYZE_DELAY);
    const errorScanResults = await createAxeBuilder(trusteeProfilePage).analyze();
    expect(errorScanResults.violations).toEqual([]);
  });

  test('public contact form showing required-field errors should not have accessibility issues', async ({
    page,
    context,
  }) => {
    const trusteeProfilePage = await openFirstTrusteeProfileInNewTab(page, context);
    await trusteeProfilePage.getByRole('button', { name: /edit trustee public overview/i }).click();

    // The mock trustee has no first or last name, so saving shows an error on both Input fields.
    await trusteeProfilePage.getByRole('button', { name: /save/i }).click();
    await expect(trusteeProfilePage.getByTestId('trustee-first-name')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await trusteeProfilePage.waitForTimeout(ANALYZE_DELAY);
    const errorScanResults = await createAxeBuilder(trusteeProfilePage).analyze();
    expect(errorScanResults.violations).toEqual([]);
  });
});
