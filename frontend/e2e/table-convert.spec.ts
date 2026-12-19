/**
 * @file table-convert.spec.ts
 * @description End-to-end tests of the simple table: a table with a number and a select column converts to a database next to its page and Undo brings the table back; a page saved by the older advanced table (types, filter, sort, totals) opens with a banner and all its text, is not changed by opening, and converts with the old filter and sort as the view; the slash menu offers Table and Database only. Each test removes what it made.
 * Runs in the `chromium` project.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, createItem, docOf, expectCaretInBlock, firstBlockText, openPage, recordOf, session, uniqueToken } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';

test.describe.configure({ mode: 'serial' });

let token = '';
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  await cleanUp(page, token);
});

// The first block's text, in either page editor (page-helpers firstBlockText).
const editorOf = firstBlockText;
const oldDocument = JSON.parse(readFileSync(new URL('../src/editor/plugins/table/testdata/oldAdvancedTable.json', import.meta.url), 'utf8')) as Record<string, unknown>;

interface ServerRow {
  id: string;
  data: Record<string, unknown>;
}

/** The bases made for this test, by name. */
async function basesOf(page: Page): Promise<{ id: string; name: string; parent: string }[]> {
  const { token: auth } = await session(page);
  const found = await page.request.get('/api/collections/items/records', {
    headers: { Authorization: auth },
    params: { filter: `name ~ '${token}' && type = 'base'`, fields: 'id,name,parent,deleted' },
  });
  return ((await found.json()) as { items: { id: string; name: string; parent: string }[] }).items;
}

async function serverRows(page: Page, id: string): Promise<ServerRow[]> {
  const { token: auth } = await session(page);
  const res = await page.request.post(`/api/bases/${id}/query`, { headers: { Authorization: auth }, data: { limit: 500 } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { rows: ServerRow[] }).rows;
}

interface BaseDocJson {
  primaryField: string;
  fieldOrder: string[];
  fields: Record<string, { name: string; type: string; config: { options?: { id: string; name: string }[] } }>;
  views: Record<string, { name: string; filter: unknown; sorts: { field: string; dir: string }[] }>;
}

async function baseDoc(page: Page, id: string): Promise<BaseDocJson> {
  const doc = (await recordOf(page, id, 'doc')).doc;
  return (typeof doc === 'string' ? JSON.parse(doc) : doc) as BaseDocJson;
}

/** Pastes at the caret, as a copy would: each format by its type. */
async function pasteData(page: Page, formats: Record<string, string>): Promise<void> {
  await page.evaluate((value) => {
    // A real paste targets the node holding the caret, inside the cell.
    const anchor = window.getSelection()?.anchorNode;
    const target = (anchor instanceof Element ? anchor : anchor?.parentElement) ?? document.activeElement;
    const data = new DataTransfer();
    for (const [type, text] of Object.entries(value)) data.setData(type, text);
    target?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, formats);
}

/** Pastes tab-separated text at the caret, as a spreadsheet's copy would. */
const pasteText = (page: Page, text: string) => pasteData(page, { 'text/plain': text });

async function openTableMenu(page: Page): Promise<void> {
  await page.locator('.yoopta-table-block').first().hover();
  await page.getByRole('button', { name: 'Table options' }).click();
}

test('a table with a number and a select column converts to a database beside the page, and Undo brings the table back', async ({ page }) => {
  const id = await openPage(page, `Table host ${token}`);
  await editorOf(page).click();
  await expectCaretInBlock(page);
  await page.keyboard.type('/table');
  await expect(page.getByText('Rows and columns of text, with colors and headers')).toBeVisible();
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  const table = page.locator('table.yoopta-table').first();
  await expect(table).toBeVisible();

  // 30 items, a number, and a state that repeats (a choice column needs few distinct values among many rows): the converter reads Qty as a number and State as a choice.
  const rows = ['Name\tQty\tState', ...Array.from({ length: 30 }, (_, i) => `Item ${i + 1}\t${(i + 1) * 5}\t${i % 3 === 0 ? 'Open' : 'Done'}`)];
  await table.locator('tbody td').first().click();
  await pasteText(page, rows.join('\n'));
  await expect(table.locator('tbody tr')).toHaveCount(31);
  await expect(table).toContainText('Item 30');

  await openTableMenu(page);
  await page.getByText('Header row').click();
  await page.getByText('Convert to database').click();

  const sheet = page.getByTestId('convert-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId('convert-rows')).toHaveText('30 rows, 3 fields');
  const fields = sheet.getByRole('list', { name: 'Fields' });
  await expect(fields).toContainText('Qty');
  await expect(fields.locator('li').nth(1)).toContainText('Number');
  await expect(fields.locator('li').nth(2)).toContainText('Select');
  await page.getByRole('button', { name: 'Convert', exact: true }).click();

  // The page now shows the base, with the same rows; the table block is gone.
  await expect(page.getByTestId('base-embed')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.locator('table.yoopta-table')).toHaveCount(0);
  await expect.poll(async () => (await basesOf(page)).length, { timeout: 15_000 }).toBe(1);
  const [base] = await basesOf(page);
  if (!base) throw new Error('no base');
  expect(base.name).toContain('table');
  expect(base.parent).toBe((await recordOf(page, id, 'parent')).parent);
  await expect.poll(async () => (await serverRows(page, base.id)).length, { timeout: 15_000 }).toBe(30);
  const doc = await baseDoc(page, base.id);
  const types = doc.fieldOrder.map((f) => doc.fields[f]?.type);
  expect(types).toEqual(['text', 'number', 'select']);
  expect(doc.fields[doc.fieldOrder[2] ?? '']?.config.options?.map((o) => o.name)).toEqual(['Open', 'Done']);
  expect(Object.values(doc.views)[0]?.name).toBe('Table');
  const quantities = (await serverRows(page, base.id)).map((r) => r.data[doc.fieldOrder[1] ?? '']).sort((a, b) => Number(a) - Number(b));
  expect(quantities).toEqual(Array.from({ length: 30 }, (_, i) => (i + 1) * 5));
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('ItemEmbed');

  // Undo puts the table back with its text and moves the new base to the trash.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('table.yoopta-table').first()).toBeVisible();
  await expect(page.locator('table.yoopta-table').first()).toContainText('Item 30');
  await expect(page.getByTestId('base-embed')).toHaveCount(0);
  await expect.poll(async () => (await recordOf(page, base.id, 'deleted')).deleted, { timeout: 15_000 }).not.toBe('');
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).not.toContain('ItemEmbed');
});

test('a table pasted from a spreadsheet offers "Make it a database" for a few seconds', async ({ page }) => {
  await openPage(page, `Paste host ${token}`);
  await editorOf(page).click();
  await expectCaretInBlock(page);
  const html = '<table><thead><tr><th>Name</th><th>Qty</th></tr></thead><tbody><tr><td>Ann</td><td>3</td></tr><tr><td>Bo</td><td>4</td></tr></tbody></table>';
  await pasteData(page, { 'text/html': html, 'text/plain': 'Name\tQty\nAnn\t3\nBo\t4' });
  const table = page.locator('table.yoopta-table').first();
  await expect(table).toContainText('Bo');
  const chip = page.getByTestId('table-paste-chip');
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page.getByTestId('convert-rows')).toHaveText('2 rows, 2 fields');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(chip).toBeHidden({ timeout: 12_000 });
});

test('a page saved by the advanced table opens unchanged with a banner, and converting applies the old filter and sort', async ({ page }) => {
  await openSignedIn(page, '/drive');
  const id = await createItem(page, { type: 'page', name: `Old table ${token}.dpage`, doc: oldDocument });
  const before = (await recordOf(page, id, 'doc')).doc;
  await page.goto(`/i/${id}`);
  const surface = page.getByTestId('page-editor-surface');
  await expect(surface).toBeVisible({ timeout: TIMEOUTS.navigation });

  const banner = page.getByTestId('table-compat-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('types, filters, sorting, totals, column names');
  await expect(banner).toContainText('unsorted and unfiltered');
  // Every cell is shown, including the row the old filter hid.
  for (const text of ['Figs', 'Apples', 'Plums', 'Pears']) await expect(surface).toContainText(text);

  // Opening changed nothing: the stored document still holds every prop (key order aside).
  await page.waitForTimeout(2000);
  expect((await recordOf(page, id, 'doc')).doc).toEqual(before);

  await page.getByRole('button', { name: 'Apply the old sort/filter once' }).click();
  await expect(page.getByTestId('convert-sheet')).toContainText('Qty');
  await page.getByRole('button', { name: 'Convert', exact: true }).click();

  const embed = page.getByTestId('base-embed');
  await expect(embed).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect.poll(async () => (await basesOf(page)).length, { timeout: 15_000 }).toBe(1);
  const [base] = await basesOf(page);
  if (!base) throw new Error('no base');
  await expect.poll(async () => (await serverRows(page, base.id)).length, { timeout: 15_000 }).toBe(4);
  const doc = await baseDoc(page, base.id);
  const view = Object.values(doc.views)[0];
  const qty = doc.fieldOrder[1] ?? '';
  expect(view?.filter).toEqual({ all: [{ field: qty, op: 'gte', value: 2 }] });
  expect(view?.sorts).toEqual([{ field: qty, dir: 'desc' }]);
  // The embed shows the view: the filtered row is out, the sort puts the largest first.
  await expect(embed.getByTestId('base-row')).toHaveCount(3);
  await expect(embed.getByTestId('base-row').first()).toContainText('Figs');
});

test('the slash menu offers Table and Database, and no advanced table', async ({ page }) => {
  await openPage(page, `Slash host ${token}`);
  await editorOf(page).click();
  await expectCaretInBlock(page);
  await page.keyboard.type('/');
  const menu = page.getByRole('listbox', { name: 'Insert a block' });
  await expect(menu.getByText('Table', { exact: true })).toBeVisible();
  await expect(menu.getByText('Database', { exact: true })).toBeVisible();
  await expect(menu.getByText(/advanced/i)).toHaveCount(0);
  await expect(menu.getByText('New database here', { exact: true })).toHaveCount(0);
});
