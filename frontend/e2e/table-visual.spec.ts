/**
 * @file table-visual.spec.ts
 * @description Axe scans and visual snapshots of the simple table (header row, banding, colors, the column menu), the compatibility banner of a page saved by the older advanced table, and the "Convert to database" sheet, light and dark.
 * Runs in the `visual` project: it makes pages and removes them when it is done.
 */
import { settleAnimations, settleFonts } from './visual-helpers';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, createItem } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';

test.describe.configure({ mode: 'serial' });
test.use({ timezoneId: 'UTC', viewport: { width: 1280, height: 800 } });

// The token shows in the page title of full-page snapshots, so it is a fixed word of fixed width: a random one made the
// title, the breadcrumb and the sidebar differ in width on every run. The workspace is new for each run, so names do not clash.
const token = 'xxxxxxxx';
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

const oldDocument = JSON.parse(readFileSync(new URL('../src/editor/plugins/table/testdata/oldAdvancedTable.json', import.meta.url), 'utf8')) as Record<string, unknown>;

const cell = (id: string, text: string, extra: Record<string, unknown> = {}) => ({ id, type: 'table-data-cell', props: { width: 180, asHeader: false, backgroundColor: null, ...extra }, children: [{ text }] });
const row = (id: string, cells: ReturnType<typeof cell>[]) => ({ id, type: 'table-row', props: { backgroundColor: null }, children: cells });

/** A simple table: a header row, banded rows, one colored cell and a right-aligned column. */
const simpleDocument = {
  b1: {
    id: 'b1',
    type: 'AdvancedTable',
    meta: { order: 0, depth: 0 },
    value: [
      {
        id: 't1',
        type: 'table',
        props: { headerRow: true, headerColumn: false, alternatingRows: true, columnBackgroundColors: {}, columnAlignments: { 1: 'right' } },
        children: [
          row('r0', [cell('c00', 'Item', { asHeader: true }), cell('c01', 'Qty', { asHeader: true }), cell('c02', 'Note', { asHeader: true })]),
          row('r1', [cell('c10', 'Apples'), cell('c11', '5'), cell('c12', 'Fresh', { backgroundColor: 'Green' })]),
          row('r2', [cell('c20', 'Pears'), cell('c21', '12'), cell('c22', 'Ripe')]),
          row('r3', [cell('c30', 'Plums'), cell('c31', '3'), cell('c32', '')]),
        ],
      },
    ],
  },
};

const serious = async (page: Page) => {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`);
};

async function openDocument(page: Page, name: string, doc: Record<string, unknown>): Promise<void> {
  await openSignedIn(page, '/drive');
  const id = await createItem(page, { type: 'page', name: `${name} ${token}.dpage`, doc });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId('page-editor-surface')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await settleFonts(page);
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Table in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('a simple table and its column menu', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openDocument(page, 'Simple table', simpleDocument);
      const block = page.locator('.yoopta-table-block').first();
      await expect(block).toContainText('Plums');
      await expect(page.getByTestId('table-compat-banner')).toHaveCount(0);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(block).toHaveScreenshot(`table-${theme}.png`, { maxDiffPixels: 400, animations: 'disabled' });

      await block.locator('.yoopta-table-row').first().locator('.yoopta-table-data-cell').nth(1).hover();
      await page.getByRole('button', { name: 'Column 2 options' }).click();
      await expect(page.getByText('Fit to text')).toBeVisible();
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`table-column-menu-${theme}.png`, { mask: [page.getByRole('tree')], maxDiffPixels: 400, animations: 'disabled' });
    });

    test('the banner of a page saved by the advanced table, and the convert sheet', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openDocument(page, 'Old table', oldDocument);
      const banner = page.getByTestId('table-compat-banner');
      await expect(banner).toBeVisible();
      expect(await serious(page)).toEqual([]);

      await page.getByRole('button', { name: 'Apply the old sort/filter once' }).click();
      await expect(page.getByTestId('convert-sheet')).toBeVisible();
      await settleAnimations(page);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`table-convert-sheet-${theme}.png`, { mask: [page.getByRole('tree')], maxDiffPixels: 400, animations: 'disabled' });
    });
  });
}
