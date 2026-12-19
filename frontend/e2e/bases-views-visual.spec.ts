/**
 * @file bases-views-visual.spec.ts
 * @description Axe scans and visual snapshots of the base views, light and dark: the grid with its month groups, footer sum and a color rule (its Colors open in the side panel), the kanban board, the gallery, the calendar (paged to November 2026) and the form.
 * Runs in the `visual` project: each test makes a base from a template and removes it when it is done.
 */
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { session } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { pickOption } from './select-helpers';
import { customize } from './bases-helpers';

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

async function openTemplate(page: Page, template: string): Promise<void> {
  await openSignedIn(page, '/bases');
  await page.getByTestId(`template-${template}`).click();
  await expect(page.getByTestId('base-grid')).toBeVisible({ timeout: TIMEOUTS.navigation });
  baseId = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  await page.evaluate(() => document.fonts.ready);
}

const serious = async (page: Page) => {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`);
};

const SHOT = { maxDiffPixels: 400, animations: 'disabled' as const, stylePath: fileURLToPath(new URL('./bases-pane-hidden.css', import.meta.url)) };

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Base views in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('the budget grid: month groups, a footer sum and a color rule in the view settings', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openTemplate(page, 'budget');
      await customize(page, 'Colors');
      await page.getByRole('button', { name: 'Add color rule' }).click();
      const rule = page.getByTestId('color-rule');
      await rule.getByRole('button', { name: 'Add condition' }).click();
      await pickOption(rule.getByLabel('Field', { exact: true }), { label: 'Recurring' });
      await rule.getByRole('radio', { name: 'Yellow' }).click();
      // The view's settings stay open in the side panel beside the grid they color.
      await expect(page.getByTestId('base-row').first()).toHaveAttribute('style', /--hue-yellow-fill/);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-budget-grid-${theme}.png`, { mask: [page.getByLabel('Status'), page.getByTestId('item-time')], ...SHOT });
    });

    test('the kanban board', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openTemplate(page, 'budget');
      await page.getByRole('tab', { name: /^By category/ }).click();
      await expect(page.getByTestId('kanban')).toBeVisible();
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-kanban-${theme}.png`, { mask: [page.getByLabel('Status'), page.getByTestId('item-time')], ...SHOT });
    });

    test('the gallery', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openTemplate(page, 'catalog');
      await page.getByRole('tab', { name: /^Gallery/ }).click();
      await expect(page.getByTestId('gallery-card')).toHaveCount(3);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-gallery-${theme}.png`, { mask: [page.getByLabel('Status'), page.getByTestId('item-time')], ...SHOT });
    });

    test('the calendar', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openTemplate(page, 'content');
      await page.getByRole('button', { name: 'Add view' }).click();
      await page.getByRole('menuitem', { name: 'Calendar' }).click();
      // Page to November 2026 whatever today is (the month with today in it would show a highlight).
      const now = new Date();
      const steps = (2026 - now.getFullYear()) * 12 + (10 - now.getMonth());
      for (let i = 0; i < Math.abs(steps); i++) await page.getByRole('button', { name: steps > 0 ? 'Next' : 'Previous' }).click();
      await expect(page.getByTestId('calendar-title')).toContainText('November 2026');
      await expect(page.getByTestId('calendar-event')).toHaveCount(2);
      expect(await serious(page)).toEqual([]);
      // Today's mark moves every day: masked, so the snapshot does not depend on the date it runs on.
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-calendar-${theme}.png`, { mask: [page.getByLabel('Status'), page.getByTestId('item-time'), page.locator('[aria-current="date"]')], ...SHOT });
    });

    test('the form', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openTemplate(page, 'reading');
      await page.getByRole('button', { name: 'Add view' }).click();
      await page.getByRole('menuitem', { name: 'Form' }).click();
      await expect(page.getByTestId('form-fill')).toBeVisible();
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-form-${theme}.png`, { mask: [page.getByLabel('Status'), page.getByTestId('item-time')], ...SHOT });
    });
  });
}
