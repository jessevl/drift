/**
 * @file bases-page-layout.spec.ts
 * @description End-to-end tests of the base page: the title row (icon and name buttons, description, view tabs) under a breadcrumb that carries only Share and More; the labelled toolbar (an active filter shows its text, the rest is in "…", the formula bar appears for a formula cell); the side panel (About this base, then a record with "n of N", walking with the arrows, back with Esc; a field from the header's small menu, over the record and back; a chart's, a pivot's, a view's and a dashboard block's settings, replacing and replaced by records and fields); and the clean dashboard with Edit layout, the range control and the pick menu. Each test removes the base it made.
 * Runs in the `chromium` project.
 */
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, session, uniqueToken } from './page-helpers';
import { GRID, batch, cell, customize, docOf, editLayout, makeBase, trackBases, type Fields } from './bases-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { pickOption } from './select-helpers';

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
  f_name: { name: 'Description', type: 'text' },
  f_date: { name: 'Date', type: 'date' },
  f_cat: { name: 'Category', type: 'select', config: { options: [{ id: 'o1', name: 'Housing' }, { id: 'o2', name: 'Groceries' }, { id: 'o3', name: 'Dining' }] } },
  f_amt: { name: 'Amount', type: 'number' },
  f_tax: { name: 'Tax', type: 'formula', config: { expression: '{Amount} * 0.1' } },
};
const ROWS: [string, string, string, number][] = [
  ['Rent Sep', '2026-09-01', 'o1', 1450],
  ['Groceries', '2026-09-06', 'o2', 86.4],
  ['Rent Oct', '2026-10-01', 'o1', 1450],
  ['Dinner', '2026-10-17', 'o3', 48.5],
  ['Old rent', '2026-05-10', 'o1', 100],
];
const dash = { id: 'v_dash', name: 'Dashboard', type: 'dashboard', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: { blocks: [
  { id: 'k1', kind: 'chart', span: 1, height: 'S', useFilter: true, spec: { type: 'number', title: 'Spent this month', y: { agg: 'sum', field: 'f_amt' }, compare: { field: 'f_date', period: 'month' } } },
  { id: 'k2', kind: 'chart', span: 1, height: 'S', useFilter: true, spec: { type: 'number', title: 'Total', y: { agg: 'sum', field: 'f_amt' } } },
] } };

async function seeded(page: Page, name: string, more: Record<string, unknown> = {}): Promise<string> {
  await page.clock.setFixedTime(new Date('2026-10-21T12:00:00Z'));
  await openSignedIn(page, '/bases');
  const doc = { ...docOf('f_name', FIELDS, { v_grid: GRID, v_dash: dash, ...more }), description: 'Spending for the renovation' };
  const id = await makeBase(page, `${name} ${token}`, doc, created);
  await batch(
    page,
    id,
    ROWS.map((r, i) => ({ op: 'create', id: `row${i}${id.slice(0, 6)}`.padEnd(15, '0').slice(0, 15), order: `a${String.fromCharCode(97 + i)}`, cells: { f_name: cell(r[0], i), f_date: cell(r[1], i), f_cat: cell(r[2], i), f_amt: cell(r[3], i) } })),
  );
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId('base-grid')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByTestId('base-row')).toHaveCount(5);
  return id;
}

test('the title row holds the icon, the name, the description and the views; the bar holds the breadcrumb, Share and More', async ({ page }) => {
  await seeded(page, 'Budget header');
  const bar = page.locator('[data-docked-bar]');
  await expect(bar.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(`Budget header ${token}`);
  await expect(bar.getByRole('button', { name: 'Share' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'More' })).toBeVisible();
  // The breadcrumb is plain text: the icon and rename buttons live in the title row.
  await expect(bar.getByRole('button', { name: 'Change icon and color' })).toHaveCount(0);
  const header = page.getByTestId('base-header');
  await expect(header.getByRole('button', { name: /Change icon and color|Add icon and color/ })).toBeVisible();
  await expect(header.getByRole('button', { name: new RegExp(`Budget header ${token}`) })).toBeVisible();
  await expect(header.getByRole('tab', { name: 'Grid' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('base-description')).toHaveText('Spending for the renovation');

  // The description is edited in place and saved with the document.
  await page.getByTestId('base-description').click();
  await page.getByTestId('base-description-input').fill('Costs by month');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('base-description')).toHaveText('Costs by month');
});

test('an active filter reads in the toolbar, the rest waits in "…", and the formula bar shows for a formula cell', async ({ page }) => {
  await seeded(page, 'Budget toolbar');
  const toolbar = page.getByRole('toolbar', { name: 'Base tools' });
  await expect(page.getByTestId('base-search')).toHaveAttribute('placeholder', 'Search 5 records');
  await expect(toolbar.getByRole('button', { name: 'Add record' })).toBeVisible();

  await page.getByTestId('filter').click();
  await page.getByRole('button', { name: 'Add condition' }).click();
  await pickOption(page.getByTestId('filter-panel').getByLabel('Operator'), 'contains');
  await page.getByTestId('filter-panel').getByLabel('Value').fill('Rent');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter')).toHaveAttribute('data-active', 'true');
  await expect(page.getByTestId('filter')).toContainText('Description contains Rent');
  await expect(page.getByTestId('base-row')).toHaveCount(3);

  // The formula bar is off until a formula cell is selected.
  await expect(page.getByTestId('formula-bar')).toHaveCount(0);
  await page.locator('[data-testid="base-cell"][data-field="f_tax"]').first().click();
  await expect(page.getByTestId('formula-bar')).toBeVisible();
  await page.locator('[data-testid="base-cell"][data-field="f_amt"]').first().click();
  await expect(page.getByTestId('formula-bar')).toHaveCount(0);
  // ... or switched on from "…".
  await page.getByTestId('toolbar-more').click();
  await page.getByText('Formula bar', { exact: true }).click();
  await expect(page.getByTestId('formula-bar')).toBeVisible();
});

test('the grid headers show the field types, and a + Field column ends the table', async ({ page }) => {
  await seeded(page, 'Budget grid');
  await expect(page.getByRole('columnheader', { name: /Amount/ }).locator('svg').first()).toBeVisible();
  await expect(page.getByTestId('add-field-header')).toContainText('Field');
  await page.getByTestId('add-field-header').click();
  await expect(page.getByTestId('add-field-panel')).toBeVisible();
});

test('the side panel describes the base, steps into a record, walks with the arrows and returns with Esc', async ({ page }) => {
  await seeded(page, 'Budget panel');
  await page.getByRole('button', { name: 'Show side panel' }).click();
  const about = page.getByTestId('base-about');
  await expect(about).toBeVisible();
  await expect(about.getByTestId('about-description')).toHaveText('Spending for the renovation');
  await expect(about).toContainText('records');
  await expect(about.getByRole('region', { name: 'Fields' })).toContainText('Amount');
  await expect(about.getByRole('region', { name: 'Fields' })).toContainText('Formula');

  // Opening a record steps in: "Base > Record", "1 of 4", property rows and its history.
  await page.getByRole('button', { name: 'Expand row 1' }).dispatchEvent('click');
  const record = page.getByTestId('record-panel');
  await expect(record).toBeVisible();
  await expect(about).toHaveCount(0);
  await expect(page.getByTestId('record-position')).toHaveText('1 of 5');
  await expect(record.getByTestId('record-prop-f_amt')).toBeVisible();
  await expect(record.getByText('History')).toBeVisible();

  // The arrows walk the records (they stop at the ends); a change in the panel reaches the grid.
  await record.getByTestId('record-back').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('record-position')).toHaveText('2 of 5');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('record-position')).toHaveText('1 of 5');
  await record.getByRole('group', { name: 'Amount' }).getByRole('textbox').fill('1500');
  await record.getByRole('group', { name: 'Amount' }).getByRole('textbox').press('Enter');
  await expect(page.getByTestId('base-row').first()).toContainText('1,500');

  // Esc and the arrow both return to the base.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('base-about')).toBeVisible();
  await page.getByRole('button', { name: 'Expand row 2' }).dispatchEvent('click');
  await page.getByRole('button', { name: 'Back to the base' }).click();
  await expect(page.getByTestId('base-about')).toBeVisible();
});

test('the header menu is small; Edit field opens the field in the side panel over the record, and Esc returns', async ({ page }) => {
  await seeded(page, 'Budget fields');
  const amount = page.getByRole('columnheader', { name: /Amount/ }).first();

  // A right click on a header opens the small menu, inside the window: the quick row, Edit field and the rest, Delete field last.
  await amount.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Amount field' });
  await expect(menu).toBeVisible();
  for (const name of ['Sort A→Z', 'Sort Z→A', 'Filter', 'Hide', 'Edit field…', 'Rename', 'Freeze column', 'Insert left', 'Insert right', 'Duplicate field', 'Delete field']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Wrap text' })).toBeVisible();
  const box = await menu.boundingBox();
  expect(box !== null && box.x >= 0 && box.x + box.width <= 1500 && box.y + box.height <= 900).toBe(true);
  // Rename swaps the list for a name field.
  await menu.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Field name' }).fill('Cost');
  await page.keyboard.press('Enter');
  const cost = page.getByRole('columnheader', { name: /Cost/ }).first();
  await expect(cost).toBeVisible();

  // With a record open, Shift+F10 on a focused header opens the menu; Edit field shows the field in the panel instead.
  await page.getByRole('button', { name: 'Expand row 1' }).dispatchEvent('click');
  await expect(page.getByTestId('record-panel')).toBeVisible();
  await page.getByRole('button', { name: 'Cost column' }).focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menu', { name: 'Cost field' }).getByRole('menuitem', { name: 'Edit field…' }).click();
  const panel = page.getByTestId('field-panel');
  await expect(panel.getByTestId('field-panel-title')).toHaveText('Cost');
  await expect(page.getByTestId('record-panel')).toHaveCount(0);
  for (const section of ['Name and description', 'Type', 'Settings', 'Editing']) await expect(panel.getByRole('region', { name: section })).toBeVisible();
  await expect(cost).toHaveAttribute('aria-current', 'true');
  // A setting applies at once and reaches the grid.
  await pickOption(panel.getByLabel('Number format'), 'currency');
  await expect(page.getByTestId('base-row').first()).toContainText('$');

  // Esc returns to the record that was open.
  await panel.getByTestId('field-back').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('record-panel')).toBeVisible();
  await expect(cost).not.toHaveAttribute('aria-current', 'true');
  // A double click opens a field over it; opening another record replaces the field.
  await page.getByRole('button', { name: 'Category column' }).dblclick();
  await expect(panel.getByTestId('field-panel-title')).toHaveText('Category');
  await expect(panel.getByRole('region', { name: 'Options' })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'Name of option Groceries' })).toBeVisible();
  await page.getByRole('button', { name: 'Expand row 2' }).dispatchEvent('click');
  await expect(page.getByTestId('record-position')).toHaveText('2 of 5');
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to the base' }).click();
  await expect(page.getByTestId('base-about')).toBeVisible();

  // About this base lists the fields: each opens in the panel, and + Field opens the new-field form.
  await page.getByTestId('base-about').getByRole('button', { name: 'Edit Tax field' }).click();
  await expect(panel.getByRole('region', { name: 'Formula' }).getByTestId('formula-editor')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the base' }).click();
  await page.getByTestId('about-add-field').click();
  await expect(page.getByTestId('add-field-panel')).toBeVisible();
});

test('the dashboard reads clean; Edit layout reveals the handles, and the range and pick narrow the blocks', async ({ page }) => {
  await seeded(page, 'Budget dashboard');
  await page.getByRole('tab', { name: 'Dashboard' }).click();
  await expect(page.getByTestId('dashboard-view')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByTestId('dashboard-block')).toHaveCount(2);
  // Clean: no handles, no resize grips, no remove buttons, no add buttons.
  await expect(page.getByTestId('block-handle')).toHaveCount(0);
  await expect(page.getByTestId('block-resize')).toHaveCount(0);
  await expect(page.getByTestId('block-remove')).toHaveCount(0);
  await expect(page.getByTestId('dashboard-add-chart')).toHaveCount(0);

  // The tile: this month's number, its delta against last month and a sparkline.
  const spent = page.getByTestId('dashboard-block').nth(0);
  await expect(spent.getByTestId('chart-number-value')).toHaveText('1,498.5');
  await expect(spent.getByTestId('chart-compare')).toContainText('\u22122.5% vs last month');
  await expect(spent.getByTestId('chart-spark')).toBeVisible();
  await expect(page.getByTestId('dashboard-live')).toHaveText('Updated live from 5 records');

  // The range works on the date field; the pick on the first choice field.
  const total = page.getByTestId('dashboard-block').nth(1).getByTestId('chart-number-value');
  await expect(total).toHaveText('3,134.9');
  await page.getByRole('radio', { name: '3 months' }).click();
  await expect(total).toHaveText('3,034.9');
  await page.getByRole('radio', { name: 'All' }).click();
  await expect(total).toHaveText('3,134.9');
  await page.getByTestId('dashboard-pick').click();
  await page.getByRole('menu', { name: 'Show by Category' }).getByText('Groceries', { exact: true }).click();
  await expect(total).toHaveText('86.4');

  await editLayout(page);
  await expect(page.getByTestId('block-handle')).toHaveCount(2);
  await expect(page.getByTestId('block-resize')).toHaveCount(2);
  await expect(page.getByTestId('block-remove')).toHaveCount(2);
  // Edit layout is in the docked bar and turns into Done; the filter button only shows while editing.
  await expect(page.getByTestId('dashboard-filter-button')).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('block-handle')).toHaveCount(0);
  await expect(page.getByTestId('dashboard-filter-button')).toHaveCount(0);
});

const view = (id: string, name: string, type: string, config: Record<string, unknown>) => ({ id, name, type, filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config });
const SETTINGS_VIEWS = {
  v_chart: view('v_chart', 'Spending', 'chart', { chart: { type: 'bar', x: { field: 'f_cat' }, y: { agg: 'sum', field: 'f_amt' } } }),
  v_pivot: view('v_pivot', 'Pivot', 'pivot', { pivot: { rows: [{ field: 'f_cat' }], measures: [{ agg: 'sum', field: 'f_amt' }] } }),
  v_board: view('v_board', 'Board', 'kanban', { groupField: 'f_cat' }),
};

test('chart, pivot, view and block settings open in the side panel, one at a time', async ({ page }) => {
  await seeded(page, 'Budget settings', SETTINGS_VIEWS);
  const panel = page.getByTestId('settings-panel');
  const heading = (name: string) => page.getByRole('heading', { name, exact: true });

  // A chart's Settings open its settings in the panel (the panel opens if it was closed); a change applies at once.
  await page.getByRole('tab', { name: 'Spending', exact: true }).click();
  await expect(page.getByTestId('chart-view')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByTestId('customize')).toHaveCount(0);
  await page.getByTestId('chart-settings-button').click();
  await expect(heading('Chart settings')).toBeVisible();
  await expect(panel.getByTestId('settings-panel-title')).toHaveText('Spending');
  await pickOption(panel.getByLabel('Chart type', { exact: true }), 'line');
  await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-chart-type', 'line');
  // The button closes them again; another view closes them too.
  await page.getByTestId('chart-settings-button').click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('base-about')).toBeVisible();
  await page.getByTestId('chart-settings-button').click();
  await expect(panel).toBeVisible();

  // A pivot's Settings: "Show as" in the panel reaches the pivot's own toolbar.
  await page.getByRole('tab', { name: 'Pivot', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByTestId('pivot-settings-button').click();
  await expect(heading('Pivot settings')).toBeVisible();
  for (const section of ['Rows', 'Columns', 'Values', 'Display']) await expect(panel.getByRole('region', { name: section, exact: true })).toBeAttached();
  await pickOption(panel.getByLabel('Show as', { exact: true }), 'total');
  await expect(page.getByLabel('Show values as')).toHaveAttribute('data-value', 'total');

  // Customize › Layout of a kanban: View settings with Layout, Fields and Colors; hiding a column hides it on the board.
  await page.getByRole('tab', { name: 'Board', exact: true }).click();
  await expect(page.getByTestId('kanban')).toBeVisible();
  await customize(page, 'Layout');
  await expect(heading('View settings')).toBeVisible();
  await expect(panel.getByTestId('settings-panel-title')).toHaveText('Board');
  await expect(page.locator('[data-testid=kanban-column][data-column=o3]')).toBeVisible();
  await panel.getByRole('checkbox', { name: 'Dining' }).uncheck();
  await expect(page.locator('[data-testid=kanban-column][data-column=o3]')).toHaveCount(0);

  // On the grid: a record replaces the settings, settings replace the record and Esc returns to it; a field replaces them.
  await page.getByRole('tab', { name: 'Grid', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand row 1' }).dispatchEvent('click');
  await expect(page.getByTestId('record-panel')).toBeVisible();
  await customize(page, 'Fields');
  await expect(page.getByTestId('record-panel')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Freeze Date column' }).click();
  await expect(panel.getByRole('button', { name: 'Freeze Date column' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByTestId('settings-back').focus();
  await expect(panel.getByTestId('settings-back')).toHaveAccessibleName('Back to the record');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('record-panel')).toBeVisible();
  await customize(page, 'Colors');
  await panel.getByRole('button', { name: 'Edit Amount field' }).click();
  await expect(page.getByTestId('field-panel')).toBeVisible();
  await expect(panel).toHaveCount(0);
  await page.getByTestId('field-back').click();
  await expect(page.getByTestId('record-panel')).toBeVisible();

  // A dashboard block's gear (while editing the layout) opens Block settings and marks the block; Done closes them.
  await page.getByRole('tab', { name: 'Dashboard', exact: true }).click();
  await editLayout(page);
  const block = page.getByTestId('dashboard-block').nth(1);
  await block.getByRole('button', { name: 'Chart settings' }).click();
  await expect(heading('Block settings')).toBeVisible();
  await expect(panel.getByTestId('settings-panel-title')).toHaveText('Total');
  await expect(block).toHaveAttribute('aria-current', 'true');
  await panel.getByPlaceholder('Untitled chart').fill('All spending');
  await expect(panel.getByTestId('settings-panel-title')).toHaveText('All spending');
  await expect(block).toContainText('All spending');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(block).not.toHaveAttribute('aria-current', 'true');
});

test('chart settings open in the phone sheet', async ({ page }) => {
  await seeded(page, 'Phone settings', SETTINGS_VIEWS);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: 'Spending', exact: true }).click();
  await expect(page.getByTestId('chart-view')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.getByTestId('chart-settings-button').click();
  const panel = page.getByTestId('settings-panel');
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box !== null && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  // Nothing in it is wider than the sheet.
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await pickOption(panel.getByLabel('Chart type', { exact: true }), 'line');
  await expect(page.getByTestId('chart-panel')).toHaveAttribute('data-chart-type', 'line');
});
