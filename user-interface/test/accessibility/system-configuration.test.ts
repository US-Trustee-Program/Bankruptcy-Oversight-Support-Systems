import test, { expect } from '@playwright/test';
import { ANALYZE_DELAY, createAxeBuilder, getUrl } from './test-constants';

test.describe('Administration > System Configuration', () => {
  test.describe.configure({ retries: 0, mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await page.goto(getUrl('/admin/system-configuration'));
    await expect(page.getByLabel('Slack webhook URL')).toBeVisible();
  });

  test('screen with no webhook URL set should not have accessibility issues', async ({ page }) => {
    // The fake API reports no webhook, so the warning alert is shown.
    await expect(page.locator('#system-configuration-webhook-status')).toBeVisible();
    await page.waitForTimeout(ANALYZE_DELAY);

    const accessibilityScanResults = await createAxeBuilder(page).analyze();
    expect(accessibilityScanResults.violations).toEqual([]);
  });

  test('saved state should not have accessibility issues', async ({ page }) => {
    await page
      .getByLabel('Slack webhook URL')
      .fill('https://hooks.slack.com/services/T000/B000/a11y'); // pragma: allowlist secret
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('System configuration saved.')).toBeVisible();
    await page.waitForTimeout(ANALYZE_DELAY);

    const accessibilityScanResults = await createAxeBuilder(page).analyze();
    expect(accessibilityScanResults.violations).toEqual([]);
  });
});
