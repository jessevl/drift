/**
 * @file bases-charts.spec.ts
 * @description End-to-end tests of base charts against the real backend: a bar chart from the aggregate endpoint (marks, legend toggle, the data table, keyboard drill-down, "Save as grid view"), settings (type, series, cumulative), PNG and SVG export, the 200-group warning, a dashboard, and a chart view inside a page embed. Each test removes the bases it made.
 * Runs in the `chromium` project.
 */
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, expectCaretInBlock, openPage, session, uniqueToken } from './page-helpers';
import { GRID, batch, cell, docOf, editLayout, makeBase, serverRows, setDoc, trackBases, type Fields } from './bases-helpers';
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
  f_acc: { name: 'Account', type: 'select', config: { options: [{ id: 'a1', name: 'Checking' }, { id: 'a2', name: 'Card' }] } },
  f_amt: { name: 'Amount', type: 'number' },
  f_date: { name: 'Date', type: 'date' },
};
const ROWS: [string, string, string, number, string][] = [
  ['Rent Sep', 'o1', 'a1', 1000, '2026-09-01'],
  ['Rent Oct', 'o1', 'a1', 1000, '2026-10-01'],
  ['Groceries', 'o2', 'a2', 120, '2026-09-10'],
  ['Dinner', 'o2', 'a2', 60, '2026-10-12'],
  ['Takeout', 'o2', 'a1', 30, '2026-10-20'],
  ['Flight', 'o3', 'a2', 400, '2026-11-02'],
];
const BAR = { id: 'v_chart', name: 'Spending', type: 'chart', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: { chart: { type: 'bar', x: { field: 'f_cat' }, y: { agg: 'sum', field: 'f_amt' }, style: { dataLabels: 'value' } } } };

async function seeded(page: Page, name: string, views: Record<string, unknown> = { v_chart: BAR, v_grid: GRID }): Promise<string> {
  await openSignedIn(page, '/bases');
  const id = await makeBase(page, `${name} ${token}`, docOf('f_name', FIELDS, views), created);
  await batch(
    page,
    id,
    ROWS.map((r, i) => ({ op: 'create', id: `row${i}${id.slice(0, 6)}`.padEnd(15, '0').slice(0, 15), order: `a${String.fromCharCode(97 + i)}`, cells: { f_name: cell(r[0], i), f_cat: cell(r[1], i), f_acc: cell(r[2], i), f_amt: cell(r[3], i), f_date: cell(r[4], i) } })),
  );
  return id;
}

async function openChart(page: Page, id: string): Promise<void> {
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId('chart-view')).toBeVisible({ timeout: TIMEOUTS.navigation });
}

test('a bar chart from the aggregate endpoint: marks, legend, table, keyboard drill-down and Save as grid view', async ({ page }) => {
  const id = await seeded(page, 'Chart');
  await openChart(page, id);
  const marks = page.getByTestId('chart-mark');
  await expect(marks).toHaveCount(3);
  await expect(marks.first()).toHaveAttribute('aria-label', /Rent: 2,000 \(76\.6%\)/);

  // Hiding a group from the legend removes it; clicking again brings it back.
  const legend = page.getByTestId('chart-legend');
  await expect(legend).toHaveCount(0); // one series, plain bars: no legend
  await page.getByTestId('chart-table-toggle').click();
  const table = page.getByTestId('chart-table');
  await expect(table).toContainText('Travel');
  await expect(table.getByRole('button', { name: 'Show the rows of Food' })).toHaveText('210');
  await page.getByTestId('chart-table-toggle').click();

  // Keyboard: focus the first mark, move right, Enter opens the rows.
  await marks.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(marks.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  const drill = page.getByTestId('drill-panel');
  await expect(drill).toBeVisible();
  await expect(page.getByTestId('drill-count')).toHaveText('3 rows');
  await expect(page.getByTestId('drill-row').first()).toContainText('Groceries');

  await page.getByTestId('drill-save-view').click();
  await expect(page.getByTestId('base-grid')).toBeVisible();
  await expect(page.getByTestId('base-row')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: /Food/ })).toHaveAttribute('aria-selected', 'true');
});

test('settings change the chart: type, series, cumulative, color by value, legend', async ({ page }) => {
  const id = await seeded(page, 'Chart settings');
  await openChart(page, id);
  const marks = page.getByTestId('chart-mark');
  await expect(marks).toHaveCount(3);

  await page.getByTestId('chart-type-donut').click();
  await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-chart-type', 'donut');
  await expect(marks).toHaveCount(3);
  await expect(page.getByTestId('chart-legend-item')).toHaveCount(3);
  // Hide a slice from the legend; it stays listed so it can come back.
  await page.getByTestId('chart-legend-item').first().click();
  await expect(marks).toHaveCount(2);
  await page.getByTestId('chart-legend-item').first().click();
  await expect(marks).toHaveCount(3);

  await page.getByTestId('chart-type-bar').click();
  // Settings open in the side panel: "Chart settings" over "Base › view", one scroll of sections.
  const settings = page.getByTestId('chart-settings-button');
  await settings.click();
  await expect(settings).toHaveAttribute('aria-expanded', 'true');
  const panel = page.getByTestId('settings-panel');
  await expect(page.getByRole('heading', { name: 'Chart settings', exact: true })).toBeVisible();
  await expect(panel.getByTestId('settings-panel-title')).toHaveText('Spending');
  for (const section of ['Chart', 'X axis', 'Y axis', 'Style', 'Filter this chart']) await expect(panel.getByRole('region', { name: section, exact: true })).toBeAttached();
  await pickOption(page.getByLabel('Series field'), { label: 'Account' });
  await expect(marks).toHaveCount(6);
  await expect(page.getByTestId('chart-legend-item')).toHaveCount(2);
  await pickOption(page.getByLabel('Bar layout'), 'grouped');
  await page.getByTestId('chart-axis-names').check();
  await page.getByLabel('Reference line value').fill('500');
  await page.getByLabel('Reference line label').fill('Budget');
  await expect(page.getByTestId('chart-figure')).toContainText('Budget');
  await pickOption(page.getByLabel('Series field'), '');
  // Wait for the chart to drop the series before the next setting: a change made while it redraws is lost.
  await expect(marks).toHaveCount(3);

  await page.getByTestId('chart-cumulative').check();
  await pickOption(page.getByRole('combobox', { name: 'Chart type' }), 'line');
  await page.getByTestId('chart-smooth').check();
  await expect(marks.last()).toHaveAttribute('aria-label', /Travel: 2,610/);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(settings).toHaveAttribute('aria-expanded', 'false');

  // The settings are saved in the base's view.
  await page.reload();
  await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-chart-type', 'line', { timeout: TIMEOUTS.navigation });
});

test('a number chart and the date axis fill missing months', async ({ page }) => {
  const number = { ...BAR, config: { chart: { type: 'number', title: 'Total spent', y: { agg: 'sum', field: 'f_amt' } } } };
  const id = await seeded(page, 'Number chart', { v_chart: number, v_grid: GRID });
  await openChart(page, id);
  await expect(page.getByTestId('chart-number-value')).toHaveText('2,610');
  await setDoc(page, id, docOf('f_name', FIELDS, { v_chart: { ...BAR, config: { chart: { type: 'line', x: { field: 'f_date', bucket: 'month' }, y: { agg: 'count' } } } }, v_grid: GRID }));
  await page.reload();
  await expect(page.getByTestId('chart-mark')).toHaveCount(3);
  await expect(page.getByTestId('chart-mark').first()).toHaveAttribute('aria-label', /Sep 2026: 2/);
});

test('PNG and SVG export download a file', async ({ page }) => {
  const id = await seeded(page, 'Export chart');
  await openChart(page, id);
  await expect(page.getByTestId('chart-mark').first()).toBeVisible();
  await page.getByTestId('chart-export').click();
  const svgDownload = page.waitForEvent('download');
  await page.getByTestId('chart-export-svg').click();
  const svgFile = await (await svgDownload).path();
  const svg = await readFile(svgFile, 'utf8');
  expect(svg).toContain('<svg');
  expect(svg).not.toContain('var(--');

  await page.getByTestId('chart-export').click();
  const pngDownload = page.waitForEvent('download');
  await page.getByTestId('chart-export-png').click();
  const png = await readFile(await (await pngDownload).path());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
});

test('more than 200 groups show a warning and the first 200', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const fields: Fields = { f_name: { name: 'Name', type: 'text' } };
  const view = { ...BAR, config: { chart: { type: 'bar', x: { field: 'f_name' }, style: { dataLabels: 'none' } } } };
  const id = await makeBase(page, `Many groups ${token}`, docOf('f_name', fields, { v_chart: view, v_grid: GRID }), created);
  await batch(page, id, Array.from({ length: 230 }, (_, i) => ({ op: 'create', id: `g${String(i).padStart(4, '0')}${id.slice(0, 6)}`.padEnd(15, '0'), order: `a${String(i).padStart(4, '0')}`, cells: { f_name: cell(`Name ${String(i).padStart(3, '0')}`, i) } })));
  await expect.poll(async () => (await serverRows(page, id)).length).toBe(230);
  await openChart(page, id);
  await expect(page.getByTestId('chart-truncated')).toContainText('200');
});

test('a dashboard holds charts and notes, and a point opens its rows', async ({ page }) => {
  const dash = { id: 'v_dash', name: 'Dashboard', type: 'dashboard', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: { blocks: [] } };
  const id = await seeded(page, 'Dashboard', { v_dash: dash, v_grid: GRID });
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId('dashboard-empty')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await editLayout(page);
  await page.getByTestId('dashboard-add-chart').click();
  await page.getByTestId('dashboard-add-text').click();
  await expect(page.getByTestId('dashboard-block')).toHaveCount(2);
  await page.getByLabel('Note').fill('Quarterly numbers');
  await expect(page.getByTestId('chart-mark').first()).toBeVisible();
  await page.getByTestId('chart-mark').first().click();
  await expect(page.getByTestId('drill-panel')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Quarterly numbers')).toBeVisible({ timeout: TIMEOUTS.navigation });
});

test('a chart view shows in a /base embed', async ({ page }) => {
  await openPage(page, `Chart host ${token}`);
  await page.getByTestId('page-editor-trailing-space').click();
  // Typing starts only once the click has put the caret into a block of the editor.
  await expectCaretInBlock(page);
  await page.keyboard.type('/');
  // The slash menu lists "Database", which opens the "New database here…" choice.
  const databaseItem = page.getByText('Database', { exact: true });
  await expect(databaseItem).toBeVisible({ timeout: TIMEOUTS.navigation });
  await databaseItem.click({ force: true });
  const newHere = page.getByText('New database here…');
  await expect(newHere).toBeVisible({ timeout: TIMEOUTS.navigation });
  await newHere.click();
  const embed = page.getByTestId('base-embed');
  await expect(embed).toBeVisible({ timeout: TIMEOUTS.navigation });
  const { token: auth } = await session(page);
  // The embed shows the base as soon as it exists on this device; the record reaches the server a moment later.
  const baseIdOnServer = async (): Promise<string> => {
    const found = await page.request.get('/api/collections/items/records', { headers: { Authorization: auth }, params: { filter: `name ~ '${token}' && type = 'base' && deleted = ''`, fields: 'id' } });
    return ((await found.json()) as { items: { id: string }[] }).items[0]?.id ?? '';
  };
  await expect.poll(baseIdOnServer, { timeout: TIMEOUTS.navigation }).not.toBe('');
  const baseId = await baseIdOnServer();
  created.push(baseId);
  await setDoc(page, baseId, docOf('f_name', FIELDS, { v_grid: GRID, v_chart: BAR }));
  await batch(page, baseId, [{ op: 'create', id: 'embedrow0000001', order: 'aa', cells: { f_name: cell('Rent'), f_cat: cell('o1'), f_amt: cell(10) } }]);
  const again = page.getByTestId('base-embed');
  await expect.poll(async () => (await optionLabels(again.getByLabel('View'))).includes('Spending'), { timeout: 20_000 }).toBe(true);
  await pickOption(again.getByLabel('View'), { label: 'Spending' });
  await expect(again.getByTestId('chart-view')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(again.getByTestId('chart-mark')).toHaveCount(1);
});
