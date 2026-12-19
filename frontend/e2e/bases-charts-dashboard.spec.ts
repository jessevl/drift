/**
 * @file bases-charts-dashboard.spec.ts
 * @description End-to-end tests of the 31e additions against the real backend: the scatter chart (marks, color groups, table, keyboard, drill-down), the median measure, "compare to the previous period" on a number chart, chart templates, and the dashboard (shared filter bar, grid slice and image blocks, reorder by drag and by keyboard, resize by pointer and by keyboard). Each test removes the bases it made.
 * Runs in the `chromium` project.
 */
import { dragTo } from './drag-helpers';
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, session, uniqueToken } from './page-helpers';
import { GRID, batch, cell, docOf, editLayout, makeBase, trackBases, type Fields } from './bases-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { optionLabels, pickOption } from './select-helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1500, height: 900 }, timezoneId: 'UTC' });

const created = trackBases();
const token = uniqueToken();
test.afterEach(async ({ page }) => {
  const { token: auth } = await session(page).catch(() => ({ token: '' }));
  if (!auth) return;
  for (const id of created.splice(0)) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: auth } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: auth } });
  }
  await cleanUp(page, token);
});

const FIELDS: Fields = {
  f_name: { name: 'Name', type: 'text' },
  f_cat: { name: 'Category', type: 'select', config: { options: [{ id: 'o1', name: 'Rent' }, { id: 'o2', name: 'Food' }, { id: 'o3', name: 'Travel' }] } },
  f_amt: { name: 'Amount', type: 'number' },
  f_qty: { name: 'Quantity', type: 'number' },
  f_date: { name: 'Date', type: 'date' },
};
const ROWS: [string, string, number, number, string][] = [
  ['Rent Sep', 'o1', 1000, 1, '2026-09-01'],
  ['Rent Oct', 'o1', 1000, 1, '2026-10-01'],
  ['Groceries', 'o2', 120, 4, '2026-09-10'],
  ['Dinner', 'o2', 60, 2, '2026-10-12'],
  ['Takeout', 'o2', 30, 3, '2026-10-20'],
  ['Flight', 'o3', 400, 2, '2026-11-02'],
];
const view = (id: string, name: string, type: string, config: Record<string, unknown>) => ({ id, name, type, filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config });

async function seeded(page: Page, name: string, views: Record<string, unknown>): Promise<string> {
  await page.clock.setFixedTime(new Date('2026-10-21T12:00:00Z'));
  await openSignedIn(page, '/bases');
  const id = await makeBase(page, `${name} ${token}`, docOf('f_name', FIELDS, { ...views, v_grid: GRID }), created);
  await batch(
    page,
    id,
    ROWS.map((r, i) => ({ op: 'create', id: `row${i}${id.slice(0, 6)}`.padEnd(15, '0').slice(0, 15), order: `a${String.fromCharCode(97 + i)}`, cells: { f_name: cell(r[0], i), f_cat: cell(r[1], i), f_amt: cell(r[2], i), f_qty: cell(r[3], i), f_date: cell(r[4], i) } })),
  );
  return id;
}

async function openView(page: Page, id: string, testId: string): Promise<void> {
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId(testId)).toBeVisible({ timeout: TIMEOUTS.navigation });
}

test('a scatter chart: one dot per row, color groups, keyboard, table and drill-down', async ({ page }) => {
  const scatter = view('v_chart', 'Scatter', 'chart', { chart: { type: 'scatter', x: { field: 'f_amt' }, y: { field: 'f_qty' }, groupBy: { field: 'f_cat' }, sizeField: 'f_amt' } });
  const id = await seeded(page, 'Scatter', { v_chart: scatter });
  await openView(page, id, 'chart-view');
  const marks = page.getByTestId('chart-mark');
  await expect(marks).toHaveCount(6);
  await expect(marks.first()).toHaveAttribute('aria-label', /Amount 30, Quantity 3, Food, Amount 30\. Press Enter/);
  await expect(page.getByTestId('chart-legend-item')).toHaveCount(3);

  // Hiding a group from the legend removes its dots.
  await page.getByTestId('chart-legend-item').first().click();
  await expect(marks).toHaveCount(4);
  await page.getByTestId('chart-legend-item').first().click();
  await expect(marks).toHaveCount(6);

  await page.getByTestId('chart-table-toggle').click();
  await expect(page.getByTestId('chart-table')).toContainText('Quantity');
  await expect(page.getByTestId('chart-table').getByRole('row')).toHaveCount(7);
  await page.getByTestId('chart-table-toggle').click();

  // One tab stop; the arrow keys walk the dots left to right; Enter shows the rows behind the dot.
  await marks.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(marks.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('drill-panel')).toBeVisible();
  await expect(page.getByTestId('drill-row').first()).toContainText('Dinner');
});

test('the scatter settings offer only number fields and the chart type switch reaches it', async ({ page }) => {
  const bar = view('v_chart', 'Spending', 'chart', { chart: { type: 'bar', x: { field: 'f_cat' } } });
  const id = await seeded(page, 'Scatter settings', { v_chart: bar });
  await openView(page, id, 'chart-view');
  await page.getByTestId('chart-type-scatter').click();
  await expect(page.getByTestId('chart-incomplete')).toBeVisible();
  await page.getByTestId('chart-settings-button').click();
  const x = page.getByLabel('Scatter X field');
  expect(await optionLabels(x)).toEqual(['Choose a number field', 'Amount', 'Quantity']);
  await pickOption(x, { label: 'Amount' });
  await pickOption(page.getByLabel('Scatter Y field'), { label: 'Quantity' });
  await expect(page.getByTestId('chart-mark')).toHaveCount(6);
});

test('the median measure is the middle value of each group', async ({ page }) => {
  const chart = view('v_chart', 'Median', 'chart', { chart: { type: 'bar', x: { field: 'f_cat' }, y: { agg: 'median', field: 'f_amt' } } });
  const id = await seeded(page, 'Median', { v_chart: chart });
  await openView(page, id, 'chart-view');
  const marks = page.getByTestId('chart-mark');
  await expect(marks).toHaveCount(3);
  await expect(marks.nth(0)).toHaveAttribute('aria-label', /Rent: 1,000/);
  await expect(marks.nth(1)).toHaveAttribute('aria-label', /Food: 60 /); // 30, 60, 120
  await expect(marks.nth(2)).toHaveAttribute('aria-label', /Travel: 400/);
  await page.getByTestId('chart-settings-button').click();
  await expect(page.getByLabel('Measure', { exact: true })).toHaveAttribute('data-value', 'median');
});

test('a number chart compares with the previous period', async ({ page }) => {
  const num = view('v_chart', 'Rows', 'chart', { chart: { type: 'number', title: 'Rows this month', compare: { field: 'f_date', period: 'month' } } });
  const id = await seeded(page, 'Compare', { v_chart: num });
  await openView(page, id, 'chart-view');
  // October has three rows, September two: up 50 percent.
  await expect(page.getByTestId('chart-number-value')).toHaveText('3');
  await expect(page.getByTestId('chart-compare')).toContainText('+50% vs last month (2)');
  await expect(page.getByTestId('chart-number')).toHaveAttribute('aria-label', /up 50% compared with last month/);

  // Without a date field the number stands alone.
  await page.getByTestId('chart-settings-button').click();
  await pickOption(page.getByLabel('Compare date field'), { label: 'No comparison' });
  await expect(page.getByTestId('chart-compare')).toHaveCount(0);
  await expect(page.getByTestId('chart-number-value')).toHaveText('6');
});

test('a chart starts from a template', async ({ page }) => {
  const empty = view('v_chart', 'Chart', 'chart', {});
  const id = await seeded(page, 'Templates', { v_chart: empty });
  await openView(page, id, 'chart-view');
  await page.getByTestId('chart-templates-button').click();
  await expect(page.getByTestId('chart-templates')).toContainText('Median Amount by Category');
  await page.getByTestId('chart-template-median-by-category').click();
  await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-chart-type', 'barH');
  await expect(page.getByTestId('chart-mark')).toHaveCount(3);
  await page.getByTestId('chart-templates-button').click();
  await page.getByTestId('chart-template-scatter').click();
  await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-chart-type', 'scatter');
  await expect(page.getByTestId('chart-mark')).toHaveCount(6);
});

const BLOCKS = [
  { id: 'b1', kind: 'chart', span: 2, spec: { type: 'bar', title: 'By category', x: { field: 'f_cat' }, y: { agg: 'sum', field: 'f_amt' } } },
  { id: 'b2', kind: 'slice', span: 1, viewId: 'v_grid', limit: 5 },
  { id: 'b3', kind: 'text', span: 1, text: 'Notes' },
];

test('the dashboard filter bar narrows the blocks that opt in', async ({ page }) => {
  const dash = view('v_dash', 'Dashboard', 'dashboard', { blocks: [...BLOCKS, { id: 'b4', kind: 'chart', span: 1, useFilter: false, spec: { type: 'number', title: 'All rows' } }], filter: { all: [{ field: 'f_cat', op: 'is', value: 'o2' }] } });
  const id = await seeded(page, 'Filter bar', { v_dash: dash });
  await openView(page, id, 'dashboard-view');
  const chip = page.getByTestId('dashboard-filter-chip');
  await expect(chip).toHaveText(/Category is Food/);
  // The chart that opts in shows only Food; the slice shows three rows; the number that opted out counts all six.
  await expect(page.getByTestId('chart-mark')).toHaveCount(1);
  await expect(page.getByTestId('slice-row')).toHaveCount(3);
  await expect(page.getByTestId('chart-number-value')).toHaveText('6');

  await page.getByRole('button', { name: /Remove filter Category is Food/ }).click();
  await expect(chip).toHaveCount(0);
  await expect(page.getByTestId('chart-mark')).toHaveCount(3);
  await expect(page.getByTestId('slice-row')).toHaveCount(5);
  // The change is saved with the view.
  await page.reload();
  await expect(page.getByTestId('dashboard-view')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByTestId('dashboard-filter-chip')).toHaveCount(0);

  // A block can opt out again. The Add filter button shows while the layout is edited.
  await editLayout(page);
  await page.getByTestId('dashboard-filter-button').click();
  await expect(page.getByTestId('filter-panel')).toBeVisible();
});

test('grid slice and image blocks', async ({ page }) => {
  const dash = view('v_dash', 'Dashboard', 'dashboard', { blocks: [] });
  const id = await seeded(page, 'Blocks', { v_dash: dash });
  await openView(page, id, 'dashboard-view');
  await editLayout(page);
  await page.getByTestId('dashboard-add-slice').click();
  await expect(page.getByTestId('slice-row')).toHaveCount(6);
  await expect(page.getByTestId('slice-count')).toHaveText('6 of 6 rows');
  await pickOption(page.getByLabel('Slice rows'), '5');
  await expect(page.getByTestId('slice-row')).toHaveCount(5);
  await page.getByTestId('slice-row').first().getByRole('button').click();
  await expect(page.getByTestId('record-panel')).toBeVisible();

  await page.goto(`/i/${id}`);
  await editLayout(page);
  await page.getByTestId('dashboard-add-image').click();
  await expect(page.getByTestId('image-empty')).toBeVisible();
  await expect(page.getByTestId('image-pick')).toBeVisible();
});

const order = async (page: Page): Promise<string[]> => page.getByTestId('dashboard-block').evaluateAll((els) => els.map((e) => e.getAttribute('data-block-id') ?? ''));

test('blocks reorder by drag and by keyboard, and resize by pointer and by keyboard', async ({ page }) => {
  const dash = view('v_dash', 'Dashboard', 'dashboard', { blocks: BLOCKS });
  const id = await seeded(page, 'Reorder', { v_dash: dash });
  await openView(page, id, 'dashboard-view');
  await expect(page.getByTestId('dashboard-block')).toHaveCount(3);
  await editLayout(page);
  expect(await order(page)).toEqual(['b1', 'b2', 'b3']);

  // Drag the third block onto the first.
  await dragTo(page, page.locator('[data-handle="b3"]'), page.locator('[data-block-id="b1"]'));
  await expect.poll(() => order(page)).toEqual(['b3', 'b1', 'b2']);

  // Keyboard: arrow keys on the handle move the block and keep the focus on it.
  const handle = page.locator('[data-handle="b3"]');
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => order(page)).toEqual(['b1', 'b3', 'b2']);
  await expect(handle).toBeFocused();
  await expect(page.getByTestId('dashboard-announce')).toHaveText(/Block 2 of 3/);
  // Shift with the arrows resizes: width in columns, height in steps.
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('[data-block-id="b3"]')).toHaveAttribute('data-span', '2');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('[data-block-id="b3"]')).toHaveAttribute('data-span', '3');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(page.locator('[data-block-id="b3"]')).toHaveAttribute('data-span', '2');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.getByTestId('dashboard-announce')).toHaveText(/height L/);

  // The resize grip: arrow keys, then a pointer drag to the right edge.
  const grip = page.locator('[data-block-id="b2"]').getByTestId('block-resize');
  await grip.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-block-id="b2"]')).toHaveAttribute('data-span', '2');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[data-block-id="b2"]')).toHaveAttribute('data-span', '1');
  const pointerGrip = page.locator('[data-block-id="b3"]').getByTestId('block-resize');
  // The blocks reflow and ease into their new spans after the keys above: press only once the grip has stopped moving.
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await pointerGrip.boundingBox());
      const settled = now === last;
      last = now;
      return settled;
    }, { intervals: [150] })
    .toBe(true);
  const box = await pointerGrip.boundingBox();
  const grid = await page.getByTestId('dashboard-grid').boundingBox();
  if (!box || !grid) throw new Error('no layout');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(grid.x + grid.width - 4, box.y + box.height / 2 + 20, { steps: 8 });
  await expect(page.getByTestId('block-resize-ghost')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('[data-block-id="b3"]')).toHaveAttribute('data-span', '3');

  // The footer lists still work, and the layout survives a reload.
  await pickOption(page.locator('[data-block-id="b1"]').getByLabel('Block width'), '1');
  // The layout is saved a moment after the last change: wait for the server to hold it before reloading.
  const { token: auth } = await session(page);
  await expect
    .poll(async () => {
      const record = (await (await page.request.get(`/api/collections/items/records/${id}`, { headers: { Authorization: auth }, params: { fields: 'doc' } })).json()) as { doc: { views: { v_dash: { config: { blocks: { id: string; span: number }[] } } } } };
      return record.doc.views.v_dash.config.blocks.find((b) => b.id === 'b1')?.span;
    }, { timeout: 20_000 })
    .toBe(1);
  await page.reload();
  await expect(page.getByTestId('dashboard-view')).toBeVisible({ timeout: TIMEOUTS.navigation });
  expect(await order(page)).toEqual(['b1', 'b3', 'b2']);
  await expect(page.locator('[data-block-id="b1"]')).toHaveAttribute('data-span', '1');
  await expect(page.locator('[data-block-id="b3"]')).toHaveAttribute('data-span', '3');
});
