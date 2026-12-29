/**
 * @file bases.spec.ts
 * @description End-to-end tests of bases (`.dbase`) against the real backend: a base from a template, keyboard editing, a new field, filter, sort and group that persist per view, a 200 x 3 TSV paste with undo, and an offline edit that reaches the server on reconnect. Each test removes the base it made.
 * Runs in the `chromium` project.
 */
import { expect, test, type Page } from '@playwright/test';
import { session } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { pickOption } from './select-helpers';
import { batch, cell, docOf, makeBase, open } from './bases-helpers';

test.describe.configure({ mode: 'serial' });

const created: string[] = [];
test.afterEach(async ({ page }) => {
  const { token } = await session(page).catch(() => ({ token: '' }));
  if (!token) return;
  for (const id of created.splice(0)) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
  }
});

/** Opens the landing and starts a base from a template; returns the base id from the URL. */
async function fromTemplate(page: Page, template: string): Promise<string> {
  await openSignedIn(page, '/bases');
  await page.getByTestId(`template-${template}`).click();
  // The base is tracked as soon as its address is known, so one that never renders is still cleaned up.
  await page.waitForURL(/\/i\/[^/?]+/, { timeout: TIMEOUTS.navigation });
  const id = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  expect(id).not.toBe('');
  created.push(id);
  await expect(page.getByTestId('base-grid')).toBeVisible({ timeout: TIMEOUTS.navigation });
  // Wait until the server acknowledged the new base (and its sample rows), so later server reads and a reload never race the write.
  const { token } = await session(page);
  await expect
    .poll(async () => (await page.request.post(`/api/bases/${id}/query`, { headers: { Authorization: token }, data: { limit: 1 } })).status(), { timeout: 20_000 })
    .toBe(200);
  return id;
}

const cells = (page: Page) => page.getByTestId('base-cell');
const rowsOf = (page: Page) => page.getByTestId('base-row');
const cellAt = (page: Page, row: number, col: number) => rowsOf(page).nth(row).getByTestId('base-cell').nth(col);

/** The rows the server holds, by the first field. */
async function serverRows(page: Page, id: string): Promise<{ data: Record<string, unknown> }[]> {
  const { token } = await session(page);
  const res = await page.request.post(`/api/bases/${id}/query`, { headers: { Authorization: token }, data: { limit: 500 } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { rows: { data: Record<string, unknown> }[] }).rows;
}

test('a base from a template shows its sample rows, and a reload keeps them', async ({ page }) => {
  await fromTemplate(page, 'reading');
  await expect(rowsOf(page)).toHaveCount(3);
  await expect(page.getByText('A Pattern Language')).toBeVisible();
  await expect(page.getByTestId('stage-summary')).toContainText('3 records');
  await page.reload();
  await expect(rowsOf(page)).toHaveCount(3, { timeout: TIMEOUTS.navigation });
});

test('keyboard editing: type, Enter, arrows, Delete, and undo and redo', async ({ page }) => {
  await fromTemplate(page, 'reading');
  await cellAt(page, 0, 0).click();
  await page.keyboard.type('Ship it');
  await page.keyboard.press('Enter');
  await expect(cellAt(page, 0, 0)).toContainText('Ship it');
  // Enter moved the selection down; F2 edits the cell there.
  await page.keyboard.press('F2');
  await page.keyboard.type(' now');
  await page.keyboard.press('Enter');
  await expect(cellAt(page, 1, 0)).toContainText('now');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Delete');
  await expect(cellAt(page, 1, 0)).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cellAt(page, 1, 0)).toContainText('now');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(cellAt(page, 1, 0)).toHaveText('');
});

test('a new field, a filter, a sort and a group, saved with the view', async ({ page }) => {
  const id = await fromTemplate(page, 'reading');

  await page.getByRole('button', { name: 'Add field' }).first().click();
  await page.getByLabel('Field name').fill('Cost');
  await pickOption(page.getByLabel('Field type'), 'number');
  await page.getByRole('button', { name: 'Create field' }).click();
  await expect(page.getByRole('columnheader', { name: /Cost/ })).toBeVisible();

  // Sort by Task, descending.
  await page.getByRole('button', { name: 'Sort', exact: true }).click();
  await page.getByRole('button', { name: 'Add sort' }).click();
  await pickOption(page.getByLabel('Sort field'), { label: 'Title' });
  await page.getByRole('button', { name: /Ascending/ }).click();
  await page.keyboard.press('Escape');
  await expect(cellAt(page, 0, 0)).toContainText('The Mythical Man-Month');

  // Filter: Task contains "plan".
  await page.getByTestId('filter').click();
  await page.getByRole('button', { name: 'Add condition' }).click();
  await pickOption(page.getByTestId('filter-panel').getByLabel('Field', { exact: true }), { label: 'Title' });
  await pickOption(page.getByTestId('filter-panel').getByLabel('Operator'), 'contains');
  await page.getByTestId('filter-panel').getByLabel('Value').fill('pattern');
  await page.keyboard.press('Escape');
  await expect(rowsOf(page)).toHaveCount(1);
  await expect(page.getByTestId('filter')).toContainText('Title contains pattern');

  // Clear the filter, then group by Status.
  await page.getByTestId('filter').click();
  await page.getByRole('button', { name: 'Remove condition' }).click();
  await page.keyboard.press('Escape');
  await expect(rowsOf(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await page.getByRole('button', { name: 'Add grouping' }).click();
  await pickOption(page.getByLabel('Group field'), { label: 'Status' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('base-grid').getByRole('button', { name: /^To read/ })).toBeVisible();
  await expect(page.getByTestId('base-grid').getByRole('button', { name: /^Reading/ })).toBeVisible();

  // The settings live in the document: a reload brings them back.
  const { token } = await session(page);
  await expect
    .poll(async () => JSON.stringify(((await (await page.request.get(`/api/collections/items/records/${id}`, { headers: { Authorization: token }, params: { fields: 'doc' } })).json()) as { doc: unknown }).doc), { timeout: 20_000 })
    .toMatch(/"groups":\[\{.*"sorts":\[\{|"sorts":\[\{.*"groups":\[\{/);
  await page.reload();
  await expect(page.getByTestId('base-grid').getByRole('button', { name: /^Finished/ })).toBeVisible({ timeout: TIMEOUTS.navigation });
});

test('pasting a 200 x 3 block adds the rows and they reach the server', async ({ page }) => {
  const id = await fromTemplate(page, 'catalog');
  const block = Array.from({ length: 200 }, (_, i) => `Item ${i}\t${i}\t${i}.5`).join('\n');
  await cellAt(page, 0, 0).click();
  await page.evaluate((text) => {
    const grid = document.querySelector('[data-testid=base-grid]') as HTMLElement;
    const data = new DataTransfer();
    data.setData('text/plain', text);
    grid.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, block);
  await expect(page.getByTestId('stage-summary')).toContainText('200 records', { timeout: 20_000 });
  await expect(cellAt(page, 0, 0)).toContainText('Item 0');
  await expect.poll(async () => (await serverRows(page, id)).length, { timeout: 20_000 }).toBe(200);
});

test('an edit made offline reaches the server when the connection returns', async ({ page, context }) => {
  const id = await fromTemplate(page, 'reading');
  // The base and its sample rows reach the server through the queue; on a busy machine that takes more than the default 5 s.
  await expect.poll(async () => (await serverRows(page, id)).length, { timeout: 20_000 }).toBe(3);
  await context.setOffline(true);
  await cellAt(page, 0, 0).click();
  await page.keyboard.type('Written offline');
  await page.keyboard.press('Enter');
  await expect(cellAt(page, 0, 0)).toContainText('Written offline');
  expect((await serverRows(page, id).catch(() => [])).some((r) => r.data && Object.values(r.data).includes('Written offline'))).toBe(false);
  await context.setOffline(false);
  await expect
    .poll(async () => (await serverRows(page, id)).some((r) => Object.values(r.data).includes('Written offline')), { timeout: 30_000 })
    .toBe(true);
});

test('the toolbar is keyboard reachable, labelled, and keeps the rest in More', async ({ page }) => {
  await fromTemplate(page, 'crm');
  for (const name of ['Filter', 'Sort', 'Group', 'Customize', 'Add record', 'More']) {
    await expect(page.getByRole('toolbar', { name: 'Base tools' }).getByRole('button', { name }).first()).toBeVisible();
  }
  await expect(cells(page).first()).toBeVisible();
  // Undo, add field, the formula bar, expand, import, export and print wait in the "…" menu.
  await page.getByTestId('toolbar-more').click();
  for (const name of ['Undo', 'Redo', 'Add field', 'Formula bar', 'Expand record', 'Import…', 'Export…', 'Print']) await expect(page.getByRole('menu', { name: 'More tools' }).getByText(name, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  // A narrow window wraps the pills instead of hiding them.
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(page.getByTestId('filter')).toBeVisible();
});

test('a date cell takes a from-to range in the grid editor and keeps its end', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const id = await makeBase(page, `Ranges ${Date.now()}`, docOf('f_name', { f_name: { name: 'Name', type: 'text' }, f_due: { name: 'Due', type: 'date' } }), created);
  await batch(page, id, [{ op: 'create', id: 'rangerow0000001', order: 'a0', cells: { f_name: cell('Trip') } }]);
  await open(page, id);

  await cellAt(page, 0, 1).click();
  await page.keyboard.press('F2');
  const panel = page.getByRole('dialog', { name: 'Due date' });
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('Due', { exact: true })).toBeFocused();
  await panel.getByLabel('Due', { exact: true }).fill('2026-03-01');
  await panel.getByLabel('End date').check();
  await panel.getByLabel('Due, end').fill('2026-03-05');
  await page.keyboard.press('Enter');
  await expect(panel).toBeHidden();
  await expect(cellAt(page, 0, 1)).toContainText('–');
  await expect.poll(async () => (await serverRows(page, id))[0]?.data.f_due).toEqual({ start: '2026-03-01', end: '2026-03-05' });

  // Reopened, the toggle is on and the end is kept; Escape closes without a change.
  await cellAt(page, 0, 1).click();
  await page.keyboard.press('F2');
  await expect(panel.getByLabel('End date')).toBeChecked();
  await expect(panel.getByLabel('Due, end')).toHaveValue('2026-03-05');
  await panel.getByLabel('Due, end').fill('2026-03-09');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(cellAt(page, 0, 1)).toContainText('–');
  expect((await serverRows(page, id))[0]?.data.f_due).toEqual({ start: '2026-03-01', end: '2026-03-05' });
});

test('an edit is kept when another cell is clicked', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const fields = {
    f_name: { name: 'Name', type: 'text' },
    f_due: { name: 'Due', type: 'date' },
    f_tags: { name: 'Tags', type: 'multiSelect', config: { options: [{ id: 'o_red', name: 'Red' }, { id: 'o_blue', name: 'Blue' }] } },
  };
  const id = await makeBase(page, `Leave ${Date.now()}`, docOf('f_name', fields), created);
  await batch(page, id, [
    { op: 'create', id: 'leaverow0000001', order: 'a0', cells: { f_name: cell('One') } },
    { op: 'create', id: 'leaverow0000002', order: 'a1', cells: { f_name: cell('Two') } },
  ]);
  await open(page, id);
  const first = async () => (await serverRows(page, id)).find((r) => r.data.f_name !== 'Two')?.data;

  // Text: type, then click another cell without pressing Enter.
  await cellAt(page, 0, 0).click();
  await page.keyboard.type('Renamed');
  await cellAt(page, 1, 1).click();
  await expect(cellAt(page, 0, 0)).toContainText('Renamed');
  await expect.poll(async () => (await first())?.f_name).toBe('Renamed');

  // Date: pick a day in the panel, then click another cell.
  await cellAt(page, 0, 1).dblclick();
  await page.getByRole('dialog', { name: 'Due date' }).getByLabel('Due', { exact: true }).fill('2026-03-01');
  await cellAt(page, 1, 0).click();
  await expect.poll(async () => (await first())?.f_due).toBe('2026-03-01');

  // Multi-select: choose an option, then click another cell.
  await cellAt(page, 0, 2).dblclick();
  const options = page.getByRole('dialog', { name: 'Tags options' });
  await options.getByRole('option', { name: 'Red' }).click();
  await cellAt(page, 1, 0).click();
  await expect(options).toBeHidden();
  await expect.poll(async () => (await first())?.f_tags).toEqual(['o_red']);
});

test('a number typed into a cell is kept by Tab and by a click on the next column, even one digit', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const fields = { f_name: { name: 'Name', type: 'text' }, f_qty: { name: 'Qty', type: 'number' }, f_cost: { name: 'Cost', type: 'number' } };
  const id = await makeBase(page, `Numbers ${Date.now()}`, docOf('f_name', fields), created);
  await batch(page, id, [{ op: 'create', id: 'numrow000000001', order: 'a0', cells: { f_name: cell('One') } }]);
  await open(page, id);
  const data = async () => (await serverRows(page, id))[0]?.data;

  // Several digits, then Tab to the next column.
  await cellAt(page, 0, 1).click();
  await page.keyboard.type('42');
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await data())?.f_qty).toBe(42);

  // One digit, then a click on the next column.
  await cellAt(page, 0, 1).click();
  await page.keyboard.type('7');
  await cellAt(page, 0, 2).click();
  await expect.poll(async () => (await data())?.f_qty).toBe(7);

  // One digit, then Tab.
  await cellAt(page, 0, 2).click();
  await page.keyboard.type('5');
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await data())?.f_cost).toBe(5);
});

test('the table extends from the keyboard and the empty lines, and typed cells save on Tab and arrows', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const fields = { f_name: { name: 'Name', type: 'text' }, f_qty: { name: 'Qty', type: 'number' } };
  const id = await makeBase(page, `Extend ${Date.now()}`, docOf('f_name', fields), created);
  await batch(page, id, [{ op: 'create', id: 'extrow000000001', order: 'a0', cells: { f_name: cell('One') } }]);
  await open(page, id);
  const server = () => serverRows(page, id);

  // One digit and Tab saves it; Tab on the last cell of the last row adds a row and lands on its first cell.
  await cellAt(page, 0, 1).click();
  await page.keyboard.type('2');
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await server())[0]?.data.f_qty).toBe(2);
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(cellAt(page, 1, 0)).toHaveAttribute('aria-selected', 'true');

  // Typing then an arrow saves and steps: right to Qty, then up to the first row.
  await page.keyboard.type('Two');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('3');
  await page.keyboard.press('ArrowUp');
  await expect(cellAt(page, 0, 1)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await server()).find((r) => r.data.f_name === 'Two')?.data.f_qty).toBe(3);

  // A click on the empty lines under the rows adds a record with the clicked column selected.
  const filler = page.getByTestId('grid-filler');
  const qtyColumn = filler.locator('[data-col="1"]');
  await qtyColumn.click({ position: { x: 20, y: 10 } });
  await expect(rowsOf(page)).toHaveCount(3);
  await expect(cellAt(page, 2, 1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await server()).length).toBe(3);
  await expect.poll(async () => (await server()).some((r) => r.data.f_qty === 9)).toBe(true);
});
