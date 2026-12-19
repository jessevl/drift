/**
 * @file bases-helpers.ts
 * @description Setup helpers for the base specs that need computed fields, relations or specific views: make a base from a schema through the record API, set its document, write rows through the batch endpoint with client clocks, read the rows the server holds, and open a base. Nothing here clicks through the UI.
 */
import { expect, type Page } from '@playwright/test';
import { createItem, session } from './page-helpers';
import { TIMEOUTS } from './test-config';

/** The ids of the bases a spec made, for its cleanup. */
export function trackBases(): string[] {
  return [];
}

export const GRID = { id: 'v_grid', name: 'Grid', type: 'grid', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: {} };
export const clock = (n = 0) => `${String(Date.now() + n).padStart(15, '0')}:000000:e2e`;
export const cell = (v: unknown, n = 0) => ({ v, hlc: clock(n) });

export type Fields = Record<string, { name: string; type: string; config?: Record<string, unknown> }>;

export function docOf(primary: string, fields: Fields, views: Record<string, unknown> = { v_grid: GRID }) {
  return {
    version: 1,
    primaryField: primary,
    fields: Object.fromEntries(Object.entries(fields).map(([id, f]) => [id, { id, config: {}, ...f }])),
    fieldOrder: Object.keys(fields),
    views,
    viewOrder: Object.keys(views),
    autoSeq: 1,
  };
}

export async function makeBase(page: Page, name: string, doc: unknown, created: string[]): Promise<string> {
  const id = await createItem(page, { type: 'base', name: `${name}.dbase`, doc });
  created.push(id);
  return id;
}

export async function setDoc(page: Page, id: string, doc: unknown): Promise<void> {
  const { token } = await session(page);
  const res = await page.request.patch(`/api/collections/items/records/${id}`, { headers: { Authorization: token }, data: { doc } });
  expect(res.ok(), await res.text()).toBe(true);
}

export async function batch(page: Page, id: string, ops: unknown[]): Promise<void> {
  const { token } = await session(page);
  const res = await page.request.post(`/api/bases/${id}/rows/batch`, { headers: { Authorization: token }, data: { ops } });
  expect(res.ok(), await res.text()).toBe(true);
  expect(((await res.json()) as { rejected: unknown[] }).rejected).toEqual([]);
}

export async function serverRows(page: Page, id: string): Promise<{ id: string; data: Record<string, unknown>; calc: Record<string, unknown> }[]> {
  const { token } = await session(page);
  const res = await page.request.post(`/api/bases/${id}/query`, { headers: { Authorization: token }, data: { limit: 500 } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { rows: { id: string; data: Record<string, unknown>; calc: Record<string, unknown> }[] }).rows;
}

export async function open(page: Page, id: string): Promise<void> {
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId('base-grid')).toBeVisible({ timeout: TIMEOUTS.navigation });
}


/** Opens an entry of the toolbar's Customize menu (Fields, Layout, Colors): the view's settings in the side panel, at that section. With the side panel open the toolbar may be too narrow for the pill: Customize then waits in "…". */
export async function customize(page: Page, entry: 'Fields' | 'Layout' | 'Colors'): Promise<void> {
  const item = page.getByRole('menuitem', { name: entry, exact: true });
  // The pill can move between the row and "…" while the side panel slides and the toolbar's width settles: retry.
  await expect(async () => {
    if (!(await item.isVisible())) {
      const pill = page.getByTestId('customize');
      if (await pill.isVisible()) await pill.click({ timeout: 1000 });
      else {
        await page.getByTestId('toolbar-more').click({ timeout: 1000 });
        await page.getByRole('menuitem', { name: 'Customize' }).click({ timeout: 1000 });
      }
    }
    await expect(item).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await item.click();
  await expect(page.getByTestId('settings-panel').getByRole('region', { name: entry, exact: true })).toBeVisible();
}

/** Opens an entry of the toolbar's "…" menu (Import…, Export…, Expand record). */
export async function fromMore(page: Page, entry: string | RegExp): Promise<void> {
  await page.getByTestId('toolbar-more').click();
  await page.getByRole('menuitem', { name: entry }).click();
}

/** Switches a dashboard to "Edit layout" (a button of the docked bar; handles, resize grips and the add buttons show). It reads "Done" while on. */
export async function editLayout(page: Page): Promise<void> {
  if (!(await page.getByTestId('dashboard-edit-tools').isVisible())) await page.getByRole('button', { name: 'Edit layout', exact: true }).click();
  await expect(page.getByTestId('dashboard-edit-tools')).toBeVisible();
}
