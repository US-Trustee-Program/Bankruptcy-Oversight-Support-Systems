import test, { expect } from '@playwright/test';
import { ANALYZE_DELAY, createAxeBuilder, getUrl } from './test-constants';

test.describe('Trustee Data Report admin page', () => {
  test.describe.configure({ retries: 0, mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await page.goto(getUrl('/admin/trustee-data-report'));
    // The fake API starts with one completed report.
    await expect(page.getByTestId('trustee-data-report-results')).toBeVisible();
  });

  async function expectNoViolations(page: Parameters<typeof createAxeBuilder>[0]) {
    await page.waitForTimeout(ANALYZE_DELAY);
    const accessibilityScanResults = await createAxeBuilder(page).analyze();
    expect(accessibilityScanResults.violations).toEqual([]);
  }

  test('latest results should not have accessibility issues', async ({ page }) => {
    await expectNoViolations(page);
  });

  test('a report in progress should not have accessibility issues', async ({ page }) => {
    await page.getByTestId('button-trustee-data-report-start').click();
    await expect(page.getByTestId('trustee-data-report-active')).toBeVisible();

    await expectNoViolations(page);
  });

  test('the rows behind a count should not have accessibility issues', async ({ page }) => {
    await page.getByTestId('trustee-data-report-count-field-differences').locator('a').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/profile differences/);
    await expect(page.getByRole('table')).toBeVisible();

    await expectNoViolations(page);
  });

  test('a list narrowed by the Field filter should not have accessibility issues', async ({
    page,
  }) => {
    await page.getByTestId('trustee-data-report-count-field-differences').locator('a').click();
    await page.getByRole('combobox', { name: 'Field' }).selectOption('publicAddress');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/public address differences/);
    await expect(page.getByRole('table')).toBeVisible();

    await expectNoViolations(page);
  });

  test('a list with the Cause column should not have accessibility issues', async ({ page }) => {
    await page.goto(getUrl('/admin/trustee-data-report/differences?kind=field'));
    await expect(page.getByRole('columnheader', { name: 'Cause' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Differed since load' }).first()).toBeVisible();
    await expect(
      page.getByRole('cell', { name: /^Changed in CAMS by Mock Admin on / }).first(),
    ).toBeVisible();

    await expectNoViolations(page);
  });

  test('a paged list should not have accessibility issues', async ({ page }) => {
    await page.goto(getUrl('/admin/trustee-data-report/differences?kind=cams-only'));
    await expect(page.getByTestId('pagination-button-next-results')).toBeVisible();

    await expectNoViolations(page);
  });

  test('untranslated TOD appointments should not have accessibility issues', async ({ page }) => {
    await page.goto(
      getUrl('/admin/trustee-data-report/differences?kind=tod-appointment-not-translated'),
    );
    await expect(page.getByRole('table')).toBeVisible();

    await expectNoViolations(page);
  });
});
