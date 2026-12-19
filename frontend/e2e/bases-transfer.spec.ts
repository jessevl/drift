/**
 * @file bases-transfer.spec.ts
 * @description End-to-end tests of base import and export (CSV with a per-cell report and Undo import, XLSX into a new base, CSV and XLSX downloads), the row History tab, a base embedded in a page (edits in place, overrides stay in the block), and pages made from rows (Create page, a deleted page, the `?row=` deep link). Each test removes what it made.
 * Runs in the `chromium` project.
 */
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';
import { cleanUp, expectCaretInBlock, openPage, session, uniqueToken } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { pickOption } from './select-helpers';
import { fromMore } from './bases-helpers';

test.describe.configure({ mode: 'serial' });

const created: string[] = [];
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

async function fromTemplate(page: Page, template: string): Promise<string> {
  await openSignedIn(page, '/bases');
  await page.getByTestId(`template-${template}`).click();
  // The base is tracked as soon as its address is known, so one that never renders is still cleaned up.
  await page.waitForURL(/\/i\/[^/?]+/, { timeout: TIMEOUTS.navigation });
  const id = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  expect(id).not.toBe('');
  created.push(id);
  await expect(page.getByTestId('base-grid')).toBeVisible({ timeout: TIMEOUTS.navigation });
  return id;
}

const rowsOf = (page: Page) => page.getByTestId('base-row');
const cellAt = (page: Page, row: number, col: number) => rowsOf(page).nth(row).getByTestId('base-cell').nth(col);

interface ServerRow {
  id: string;
  data: Record<string, unknown>;
}

async function serverRows(page: Page, id: string): Promise<ServerRow[]> {
  const { token: auth } = await session(page);
  const res = await page.request.post(`/api/bases/${id}/query`, { headers: { Authorization: auth }, data: { limit: 500 } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { rows: ServerRow[] }).rows;
}

async function docOf(page: Page, id: string): Promise<{ fields: Record<string, { name: string; type: string }>; views: Record<string, { fields: { id: string; hidden?: boolean }[] }> }> {
  const { token: auth } = await session(page);
  const res = await page.request.get(`/api/collections/items/records/${id}`, { headers: { Authorization: auth }, params: { fields: 'doc' } });
  const body = (await res.json()) as { doc: unknown };
  return (typeof body.doc === 'string' ? JSON.parse(body.doc) : body.doc) as never;
}

test('a CSV import maps columns, reports cells that do not fit, and Undo import takes the rows away', async ({ page }) => {
  const id = await fromTemplate(page, 'blank');
  await fromMore(page, 'Import…');
  const csv = 'Name,Qty,Due,Done,Status\nApple,5,2026-03-01,yes,Open\nPear,many,2026-03-09,no,Closed\nFig,3,2026-04-02,yes,Open\n';
  await page.getByTestId('import-file').setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByTestId('import-preview')).toContainText('Pear');
  await page.getByRole('button', { name: 'Next' }).click();

  // Name maps to the existing Name field; the others become new fields with detected types.
  const mapping = page.getByTestId('import-mapping');
  await expect(mapping.getByLabel('Where Name goes')).toHaveAttribute('data-value', /^field:/);
  await expect(mapping.getByLabel('Type of Done')).toHaveAttribute('data-value', 'checkbox');
  await expect(mapping.getByLabel('Type of Due')).toHaveAttribute('data-value', 'date');
  await pickOption(mapping.getByLabel('Type of Qty'), 'number'); // "many" is not a number: one cell is reported
  await page.getByTestId('import-run').click();

  const done = page.getByTestId('import-done');
  await expect(done).toContainText('Imported 3 rows', { timeout: TIMEOUTS.navigation });
  await expect(done).toContainText('1 cells did not fit');
  await expect(done).toContainText('Row 2, Qty');
  await expect.poll(async () => (await serverRows(page, id)).length, { timeout: 15_000 }).toBe(3);
  const fields = Object.values((await docOf(page, id)).fields);
  expect(fields.map((f) => `${f.name}:${f.type}`)).toEqual(expect.arrayContaining(['Qty:number', 'Due:date', 'Done:checkbox', 'Status:text']));

  // The grid shows the rows without a reload.
  await page.getByTestId('import-finish').click();
  await expect(rowsOf(page)).toHaveCount(3, { timeout: 15_000 });
  await expect(page.getByText('Apple')).toBeVisible();
});

test('Undo import in the wizard moves the imported rows to the trash', async ({ page }) => {
  const id = await fromTemplate(page, 'blank');
  await fromMore(page, 'Import…');
  await page.getByTestId('import-paste').fill('Name\tNote\nOne\tfirst\nTwo\tsecond');
  await page.getByRole('button', { name: 'Use pasted rows' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByTestId('import-run').click();
  await expect(page.getByTestId('import-done')).toContainText('Imported 2 rows', { timeout: TIMEOUTS.navigation });
  await expect.poll(async () => (await serverRows(page, id)).length, { timeout: 15_000 }).toBe(2);
  await page.getByTestId('import-undo').click();
  await expect(page.getByTestId('import-done')).toContainText('Import undone');
  await expect.poll(async () => (await serverRows(page, id)).length, { timeout: 15_000 }).toBe(0);
});

test('an XLSX file imports into a new base with typed fields', async ({ page }) => {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([['Product', 'Price', 'Shipped', 'Active'], ['Desk', 120.5, new Date(2026, 4, 3), true], ['Lamp', 30, new Date(2026, 4, 9), false]], { cellDates: true });
  XLSX.utils.book_append_sheet(book, sheet, 'Stock');
  const buffer = Buffer.from(XLSX.write(book, { type: 'buffer', bookType: 'xlsx', cellDates: true }) as Uint8Array);

  await openSignedIn(page, '/bases');
  await page.getByTestId('import-base').click();
  await page.getByTestId('import-file').setInputFiles({ name: `Stock ${token}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await expect(page.getByTestId('import-preview')).toContainText('Desk', { timeout: TIMEOUTS.navigation });
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByTestId('import-run').click();
  await expect(page.getByTestId('import-done')).toContainText('Imported 2 rows', { timeout: 20_000 });
  await page.getByTestId('import-finish').click();
  await expect(page.getByTestId('base-grid')).toBeVisible({ timeout: TIMEOUTS.navigation });
  const id = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  created.push(id);

  await expect.poll(async () => (await serverRows(page, id)).length, { timeout: 15_000 }).toBe(2);
  const doc = await docOf(page, id);
  const byName = Object.fromEntries(Object.values(doc.fields).map((f) => [f.name, f]));
  expect(byName.Price?.type).toBe('number');
  expect(byName.Shipped?.type).toBe('date');
  expect(byName.Active?.type).toBe('checkbox');
  const rows = await serverRows(page, id);
  const desk = rows.find((r) => Object.values(r.data).includes('Desk'));
  expect(desk?.data[byName.Price?.name === 'Price' ? Object.keys(doc.fields).find((k) => doc.fields[k]?.name === 'Price') ?? '' : '']).toBe(120.5);
  expect(desk?.data[Object.keys(doc.fields).find((k) => doc.fields[k]?.name === 'Shipped') ?? '']).toBe('2026-05-03');
  expect(desk?.data[Object.keys(doc.fields).find((k) => doc.fields[k]?.name === 'Active') ?? '']).toBe(true);
});

test('Export downloads the view as CSV and as an XLSX workbook', async ({ page }) => {
  const id = await fromTemplate(page, 'reading');
  await expect(rowsOf(page)).toHaveCount(3);
  await expect.poll(async () => (await serverRows(page, id)).length, { timeout: 15_000 }).toBe(3);

  const csvDownload = page.waitForEvent('download');
  await fromMore(page, 'Export…');
  await page.getByRole('menuitem', { name: 'CSV' }).first().click();
  const csvFile = await csvDownload;
  expect(csvFile.suggestedFilename()).toMatch(/\.csv$/);
  const text = await readFile(await csvFile.path(), 'utf8');
  expect(text.split('\n')[0]).toContain('Title');
  expect(text).toContain('A Pattern Language');

  const xlsxDownload = page.waitForEvent('download');
  await fromMore(page, 'Export…');
  // The first XLSX is the current view's (the second, under "All fields and rows", exports every field and row).
  await page.getByRole('menuitem', { name: 'XLSX' }).first().click();
  const xlsxFile = await xlsxDownload;
  expect(xlsxFile.suggestedFilename()).toMatch(/\.xlsx$/);
  const workbook = XLSX.read(await readFile(await xlsxFile.path()));
  const grid = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[workbook.SheetNames[0] ?? ''] ?? {}, { header: 1 });
  expect(grid).toHaveLength(4);
  expect(grid[0]).toContain('Title');
  expect(JSON.stringify(grid)).toContain('A Pattern Language');
});

test('the record panel lists who changed what', async ({ page }) => {
  await fromTemplate(page, 'reading');
  await cellAt(page, 0, 0).click();
  await page.keyboard.type('Renamed task');
  await page.keyboard.press('Enter');
  await expect(cellAt(page, 0, 0)).toContainText('Renamed task');
  await cellAt(page, 0, 0).click();
  await fromMore(page, 'Expand record');
  const list = page.getByTestId('history-list');
  await expect(list).toBeVisible({ timeout: 15_000 });
  await expect(list).toContainText('changed');
  await expect(list).toContainText('Renamed task');
});

test('a base embedded in a page is edited in place, and the embed overrides stay in the block', async ({ page }) => {
  const pageId = await openPage(page, `Embed host ${token}`);
  await page.getByTestId('page-editor-trailing-space').click();
  await expectCaretInBlock(page); // the click has put the caret in a block
  await page.keyboard.type('/');
  await page.getByText('Database', { exact: true }).click({ force: true });
  await page.getByText('New database here…').click();

  const embed = page.getByTestId('base-embed');
  await expect(embed).toBeVisible({ timeout: TIMEOUTS.navigation });
  const { token: auth } = await session(page);
  const found = await page.request.get('/api/collections/items/records', { headers: { Authorization: auth }, params: { filter: `name ~ '${token}' && type = 'base' && deleted = ''`, fields: 'id,name' } });
  const bases = ((await found.json()) as { items: { id: string; name: string }[] }).items;
  expect(bases).toHaveLength(1);
  const baseId = bases[0]?.id ?? '';

  await embed.getByTestId('embed-add-row').click();
  await expect.poll(async () => (await serverRows(page, baseId)).length, { timeout: 15_000 }).toBe(1);

  // Sort in the embed only: the page block records the override, the base's own view does not change.
  await embed.getByTestId('embed-sort').click();
  await page.getByRole('button', { name: 'Add sort' }).click();
  await pickOption(page.getByLabel('Sort field'), { label: 'Name' });
  await page.keyboard.press('Escape');
  await expect(embed.getByTestId('embed-sort')).toContainText('(1)');
  await expect
    .poll(async () => JSON.stringify(((await (await page.request.get(`/api/collections/items/records/${pageId}`, { headers: { Authorization: auth }, params: { fields: 'doc' } })).json()) as { doc: unknown }).doc), { timeout: 20_000 })
    .toMatch(/overrides.*sorts/);
  const baseDoc = await docOf(page, baseId);
  expect(JSON.stringify(baseDoc.views)).not.toContain('"sorts":[{');
});

test('Create page makes an independent page from a row; a deleted page reads "Deleted page"; ?row= opens the record', async ({ page }) => {
  const id = await fromTemplate(page, 'reading');
  await page.getByRole('button', { name: 'Add field' }).first().click();
  await page.getByLabel('Field name').fill('Brief');
  await pickOption(page.getByLabel('Field type'), 'page');
  await page.getByRole('button', { name: 'Create field' }).click();
  await expect(page.getByRole('columnheader', { name: /Brief/ })).toBeVisible();
  // The new field opens in the side panel; closing the panel gives the grid its room back.
  await expect(page.getByTestId('field-panel-title')).toHaveText('Brief');
  await page.getByRole('button', { name: 'Hide side panel' }).click();

  const lastCol = (await rowsOf(page).first().getByTestId('base-cell').count()) - 1;
  await cellAt(page, 0, lastCol).dblclick();
  await page.getByRole('menuitem', { name: 'Create page' }).click();
  const chip = cellAt(page, 0, lastCol).getByTestId('page-link');
  await expect(chip).toBeVisible({ timeout: 15_000 });

  const { token: auth } = await session(page);
  const pageIdOf = async () => Object.values((await serverRows(page, id))[0]?.data ?? {}).find((v) => typeof v === 'string' && /^[a-z0-9]{15}$/.test(v)) as string | undefined;
  await expect.poll(pageIdOf, { timeout: 15_000 }).toBeTruthy();
  const pageId = (await pageIdOf()) ?? '';
  const first = (await serverRows(page, id))[0];
  const item = (await (await page.request.get(`/api/collections/items/records/${pageId}`, { headers: { Authorization: auth }, params: { fields: 'name,type,doc' } })).json()) as { name: string; type: string; doc: unknown };
  expect(item.type).toBe('page');
  expect(item.name).toMatch(/\.dpage$/);
  expect(JSON.stringify(item.doc)).toContain(id);
  created.push(pageId);

  // Renaming the row's primary value does not rename the page.
  await cellAt(page, 0, 0).click();
  await page.keyboard.type('Something else');
  await page.keyboard.press('Enter');
  const after = (await (await page.request.get(`/api/collections/items/records/${pageId}`, { headers: { Authorization: auth }, params: { fields: 'name' } })).json()) as { name: string };
  expect(after.name).toBe(item.name);

  // The page shows the base in its backlinks (the row's page cell links to it).
  await expect
    .poll(async () => ((await (await page.request.get(`/api/items/${pageId}/backlinks`, { headers: { Authorization: auth } })).json()) as { items: { id: string }[] }).items.map((i) => i.id), { timeout: 15_000 })
    .toContain(id);

  // Delete the page: the row keeps the id and the cell reads "Deleted page".
  await page.request.delete(`/api/items/${pageId}`, { headers: { Authorization: auth } });
  await expect(cellAt(page, 0, lastCol)).toContainText('Deleted page', { timeout: 15_000 });
  expect((await serverRows(page, id)).some((r) => Object.values(r.data).includes(pageId))).toBe(true);

  // A deep link opens the record.
  const rowId = first?.id ?? '';
  await page.goto(`/i/${id}?row=${rowId}`);
  await expect(page.getByTestId('record-panel')).toBeVisible({ timeout: TIMEOUTS.navigation });
});
