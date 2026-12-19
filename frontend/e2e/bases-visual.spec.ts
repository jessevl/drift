/**
 * @file bases-visual.spec.ts
 * @description Axe scans and visual snapshots of the Bases landing and a base's grid with its toolbar card, light and dark, desktop and phone, with the filter popover open once. Dates and times are masked.
 * Runs in the `visual` project: it makes a "Budget tracker" base from the template and removes it when it is done.
 */
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Page } from '@playwright/test';
import { session } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';

const PANE_HIDDEN = fileURLToPath(new URL('./bases-pane-hidden.css', import.meta.url));

test.describe.configure({ mode: 'serial' });
test.use({ timezoneId: 'UTC', viewport: { width: 1440, height: 900 } });

let baseId = '';
test.afterEach(async ({ page }) => {
  if (!baseId) return;
  const { token } = await session(page);
  await page.request.delete(`/api/items/${baseId}`, { headers: { Authorization: token } });
  await page.request.delete(`/api/trash/${baseId}`, { headers: { Authorization: token } });
  baseId = '';
});

async function openBase(page: Page): Promise<void> {
  await openSignedIn(page, '/bases');
  await page.getByTestId('template-budget').click();
  await expect(page.getByTestId('base-row')).toHaveCount(10, { timeout: TIMEOUTS.navigation });
  baseId = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  await page.evaluate(() => document.fonts.ready);
}

const serious = async (page: Page) => {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`);
};

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Bases in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('the grid with its toolbar card', { tag: '@visual' }, async ({ page }) => {
      await openBase(page);
      await page.getByTestId('base-cell').first().click();
      expect(await serious(page)).toEqual([]);
      await expect(page).toHaveScreenshot(`base-grid-${theme}.png`, { mask: [page.getByLabel('Status'), page.getByTestId('item-time'), page.getByTestId('base-cell').filter({ hasText: /^[A-Z][a-z]{2} \d/ })], maxDiffPixels: 400, animations: 'disabled', stylePath: PANE_HIDDEN });
    });

    test('the filter popover', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openBase(page);
      await page.getByTestId('filter').click();
      await page.getByRole('button', { name: 'Add condition' }).click();
      await expect(page.getByTestId('filter-condition')).toBeVisible();
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-filter-${theme}.png`, { mask: [page.getByLabel('Status'), page.getByTestId('base-cell').filter({ hasText: /^[A-Z][a-z]{2} \d/ })], maxDiffPixels: 400, animations: 'disabled', stylePath: PANE_HIDDEN });
    });

    if (theme === 'light') {
      test('the landing with its templates', { tag: '@visual' }, async ({ page }) => {
        await openSignedIn(page, '/bases');
        await expect(page.getByTestId('template-crm')).toBeVisible({ timeout: TIMEOUTS.navigation });
        await expect(page).toHaveScreenshot(`bases-landing-${theme}.png`, { mask: [page.getByTestId('item-time')], maxDiffPixels: 400, animations: 'disabled', stylePath: PANE_HIDDEN });
      });
    }
  });
}

test.describe('Bases on a phone', () => {
  const { defaultBrowserType: _browser, ...IPHONE } = devices['iPhone 13'];
  void _browser;
  test.use({ ...IPHONE, deviceScaleFactor: 1, viewport: { width: 390, height: 844 } });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('drift-pwa-install-dismissed', new Date().toISOString()));
  });

  test('rows become cards and the toolbar folds into More', { tag: '@visual' }, async ({ page }) => {
    await openSignedIn(page, '/bases');
    await page.getByTestId('template-budget').click();
    await expect(page.getByTestId('base-cards')).toBeVisible({ timeout: TIMEOUTS.navigation });
    baseId = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    await expect(page.getByTestId('toolbar-more')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot('base-phone.png', { maxDiffPixels: 400, animations: 'disabled', stylePath: PANE_HIDDEN });
  });
});
