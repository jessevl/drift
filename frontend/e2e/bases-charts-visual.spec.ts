/**
 * @file bases-charts-visual.spec.ts
 * @description Axe scans and visual snapshots of base charts, light and dark: a stacked bar chart with data labels and a reference line, a donut, a smoothed area chart, the "View as table" form, a scatter chart, and two dashboards (one with the filter bar, a comparison, a grid slice and an empty image block). Runs in the `visual` project; each test makes its own base and removes it.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { session } from './page-helpers';
import { GRID, batch, cell, docOf, makeBase, trackBases, type Fields } from './bases-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';

test.describe.configure({ mode: 'serial' });
test.use({ timezoneId: 'UTC', viewport: { width: 1440, height: 900 } });

const created = trackBases();
test.afterEach(async ({ page }) => {
  const { token } = await session(page).catch(() => ({ token: '' }));
  if (!token) return;
  for (const id of created.splice(0)) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
  }
});

const FIELDS: Fields = {
  f_name: { name: 'Description', type: 'text' },
  f_cat: { name: 'Category', type: 'select', config: { options: ['Housing', 'Groceries', 'Transport', 'Utilities', 'Dining'].map((name, i) => ({ id: `o${i + 1}`, name })) } },
  f_acc: { name: 'Account', type: 'select', config: { options: [{ id: 'a1', name: 'Checking' }, { id: 'a2', name: 'Credit card' }] } },
  f_amt: { name: 'Amount', type: 'number' },
  f_qty: { name: 'Visits', type: 'number' },
  f_date: { name: 'Date', type: 'date' },
};
// [category, account, amount, date]
const ROWS: [string, string, number, string][] = [
  ['o1', 'a1', 1450, '2026-07-01'], ['o1', 'a1', 1450, '2026-08-01'], ['o1', 'a1', 1450, '2026-09-01'], ['o1', 'a1', 1450, '2026-10-01'],
  ['o2', 'a2', 310, '2026-07-12'], ['o2', 'a2', 360, '2026-08-09'], ['o2', 'a1', 290, '2026-09-14'], ['o2', 'a2', 340, '2026-10-11'],
  ['o3', 'a2', 75, '2026-07-04'], ['o3', 'a2', 75, '2026-08-04'], ['o3', 'a2', 75, '2026-09-04'], ['o3', 'a2', 75, '2026-10-04'],
  ['o4', 'a1', 120, '2026-07-18'], ['o4', 'a1', 135, '2026-08-18'], ['o4', 'a1', 110, '2026-09-18'], ['o4', 'a1', 145, '2026-10-18'],
  ['o5', 'a2', 90, '2026-07-21'], ['o5', 'a2', 140, '2026-08-25'], ['o5', 'a2', 60, '2026-09-27'], ['o5', 'a2', 105, '2026-10-19'],
];

const chart = (id: string, name: string, c: Record<string, unknown>) => ({ id, name, type: 'chart', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: { chart: c } });

async function seed(page: Page, views: Record<string, unknown>): Promise<string> {
  await openSignedIn(page, '/bases');
  const id = await makeBase(page, 'Chart snapshots', docOf('f_name', FIELDS, { ...views, v_grid: GRID }), created);
  await batch(
    page,
    id,
    ROWS.map((r, i) => ({ op: 'create', id: `vis${String(i).padStart(2, '0')}${id.slice(0, 6)}`.padEnd(15, '0'), order: `a${String(i).padStart(3, '0')}`, cells: { f_name: cell(`Row ${i}`, i), f_cat: cell(r[0], i), f_acc: cell(r[1], i), f_amt: cell(r[2], i), f_qty: cell((i * 5) % 7 + 1, i), f_date: cell(r[3], i) } })),
  );
  return id;
}

async function show(page: Page, id: string, marks: number): Promise<void> {
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId('chart-mark')).toHaveCount(marks, { timeout: TIMEOUTS.navigation });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

const serious = async (page: Page) => {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`);
};
const SHOT = { maxDiffPixels: 500, animations: 'disabled' as const };

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Charts in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('a stacked bar chart with labels, a legend and a reference line', { tag: '@visual' }, async ({ page }) => {
      const id = await seed(page, { v_chart: chart('v_chart', 'Spending', { type: 'bar', x: { field: 'f_date', bucket: 'month' }, y: { agg: 'sum', field: 'f_amt' }, groupBy: { field: 'f_acc' }, style: { dataLabels: 'value', axisNames: true, referenceLine: { value: 2000, label: 'Budget' } } }) });
      await show(page, id, 8);
      expect(await serious(page)).toEqual([]);
      await expect(page).toHaveScreenshot(`chart-stacked-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
    });

    test('a donut with percent labels', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      const id = await seed(page, { v_chart: chart('v_chart', 'Share', { type: 'donut', x: { field: 'f_cat', sort: 'value' }, y: { agg: 'sum', field: 'f_amt' }, style: { dataLabels: 'percent' } }) });
      await show(page, id, 5);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`chart-donut-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
    });

    test('a smooth cumulative area chart, then the same data as a table', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      const id = await seed(page, { v_chart: chart('v_chart', 'Running total', { type: 'area', x: { field: 'f_date', bucket: 'month' }, y: { agg: 'sum', field: 'f_amt', cumulative: true }, style: { smooth: true, gradient: true } }) });
      await show(page, id, 4);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`chart-area-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
      await page.getByTestId('chart-table-toggle').click();
      await expect(page.getByTestId('chart-table')).toBeVisible();
      expect(await serious(page)).toEqual([]);
    });

    test('a dashboard of two charts and a number', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      const blocks = [
        { id: 'c_total', kind: 'chart', span: 1, spec: { type: 'number', title: 'Total spent', y: { agg: 'sum', field: 'f_amt' } } },
        { id: 'c_bars', kind: 'chart', span: 2, spec: { type: 'barH', title: 'By category', x: { field: 'f_cat', sort: 'value' }, y: { agg: 'sum', field: 'f_amt' }, style: { dataLabels: 'value', height: 'S' } } },
        { id: 'c_line', kind: 'chart', span: 3, spec: { type: 'line', title: 'Per month', x: { field: 'f_date', bucket: 'month' }, y: { agg: 'count' }, style: { height: 'S' } } },
      ];
      const id = await seed(page, { v_dash: { id: 'v_dash', name: 'Dashboard', type: 'dashboard', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: { blocks } } });
      await page.goto(`/i/${id}`);
      await expect(page.getByTestId('chart-number-value')).toHaveText('8,305', { timeout: TIMEOUTS.navigation });
      await expect(page.getByTestId('chart-mark')).toHaveCount(9);
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`chart-dashboard-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
    });

    test('a scatter chart with color groups and sized dots', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      const id = await seed(page, { v_chart: chart('v_chart', 'Scatter', { type: 'scatter', x: { field: 'f_amt' }, y: { field: 'f_qty' }, groupBy: { field: 'f_acc' }, sizeField: 'f_amt', style: { grid: 'both' } }) });
      await show(page, id, 20);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`chart-scatter-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
    });

    test('a dashboard with the filter bar, a comparison, a grid slice and an image block', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-10-21T12:00:00Z'));
      const blocks = [
        { id: 'c_total', kind: 'chart', span: 1, spec: { type: 'number', title: 'Spent this month', y: { agg: 'sum', field: 'f_amt' }, compare: { field: 'f_date', period: 'month' } } },
        { id: 'c_med', kind: 'chart', span: 2, spec: { type: 'bar', title: 'Median by category', x: { field: 'f_cat', sort: 'value' }, y: { agg: 'median', field: 'f_amt' }, style: { height: 'S' } } },
        { id: 'c_slice', kind: 'slice', span: 2, viewId: 'v_grid', limit: 5, height: 'S' },
        { id: 'c_img', kind: 'image', span: 1, height: 'S' },
      ];
      const config = { blocks, filter: { all: [{ field: 'f_acc', op: 'is', value: 'a1' }] } };
      const id = await seed(page, { v_dash: { id: 'v_dash', name: 'Dashboard', type: 'dashboard', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config } });
      await page.goto(`/i/${id}`);
      await expect(page.getByTestId('chart-compare')).toContainText('vs last month', { timeout: TIMEOUTS.navigation });
      await expect(page.getByTestId('slice-row')).toHaveCount(5);
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`chart-dashboard-extras-${theme}.png`, { mask: [page.getByTestId('item-time'), page.getByTestId('slice-block')], ...SHOT });
    });
  });
}
