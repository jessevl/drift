/**
 * @file bases-transfer-visual.spec.ts
 * @description Axe scans and visual snapshots of the import wizard (mapping step), a base embedded in a page, and the row History tab, light and dark.
 * Runs in the `visual` project: it makes a "Reading list" base (and a page for the embed) and removes them when it is done.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, expectCaretInBlock, openPage, session, uniqueToken } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { fromMore } from './bases-helpers';
import { settleAnimations } from './visual-helpers';

test.describe.configure({ mode: 'serial' });
test.use({ timezoneId: 'UTC', viewport: { width: 1280, height: 800 } });

const token = uniqueToken();
const created: string[] = [];
test.afterEach(async ({ page }) => {
  const { token: auth } = await session(page).catch(() => ({ token: '' }));
  if (!auth) return;
  for (const id of created.splice(0)) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: auth } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: auth } });
  }
  await cleanUp(page, token);
});

const serious = async (page: Page) => {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`);
};

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Base transfer in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('the import wizard mapping step', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openSignedIn(page, '/bases');
      await page.getByTestId('import-base').click();
      const csv = 'Name,Qty,Due,Done\nApple,5,2026-03-01,yes\nPear,2,2026-03-09,no\n';
      await page.getByTestId('import-file').setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await expect(page.getByTestId('import-preview')).toContainText('Pear');
      if (theme === 'light') await expect(page).toHaveScreenshot(`import-review-${theme}.png`, { maxDiffPixels: 400, animations: 'disabled' });
      await page.getByRole('button', { name: 'Next' }).click();
      await expect(page.getByTestId('import-mapping')).toBeVisible();
      // The step's buttons change color as it comes in: a scan taken mid-transition on a loaded machine reads blended colors.
      await settleAnimations(page);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`import-mapping-${theme}.png`, { maxDiffPixels: 400, animations: 'disabled' });
    });

    test('a base embedded in a page', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openPage(page, `Visual host ${token}`);
      await page.getByTestId('page-editor-trailing-space').click();
      await expectCaretInBlock(page); // the click has put the caret in a block
      await page.keyboard.type('/');
      await page.getByText('Database', { exact: true }).click({ force: true });
      await page.getByText('New database here…').click();
      await expect(page.getByTestId('base-embed')).toBeVisible({ timeout: TIMEOUTS.navigation });
      await page.getByTestId('embed-add-row').click();
      await expect(page.getByTestId('base-embed').getByTestId('base-row')).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page.getByTestId('base-embed')).toHaveScreenshot(`base-embed-${theme}.png`, { maxDiffPixels: 400, animations: 'disabled' });
    });

    test('the row History tab', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openSignedIn(page, '/bases');
      await page.getByTestId('template-reading').click();
      await page.waitForURL(/\/i\/[^/?]+/, { timeout: TIMEOUTS.navigation });
      created.push(/\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '');
      await expect(page.getByTestId('base-row')).toHaveCount(3, { timeout: TIMEOUTS.navigation });
      await page.getByTestId('base-cell').first().click();
      await page.keyboard.type('Renamed task');
      await page.keyboard.press('Enter');
      await page.getByTestId('base-cell').first().click();
      await fromMore(page, 'Expand record');
      await expect(page.getByTestId('history-list')).toContainText('Renamed task', { timeout: 15_000 });
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page.getByTestId('record-panel')).toHaveScreenshot(`row-history-${theme}.png`, { mask: [page.getByTestId('history-list').locator('span.text-xs')], maxDiffPixels: 400, animations: 'disabled' });
    });
  });
}
