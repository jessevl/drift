/**
 * @file bases-grid-edits.spec.ts
 * @description End-to-end: a value typed or picked in a grid cell is saved when the next click lands on another cell,
 * for text, number, date and multi-select cells. The click unmounts the cell's editor before its input blurs, which used
 * to drop the value (the old one came back) while the same edit in the side panel saved.
 */
import { expect, test } from '@playwright/test';
import { batch, docOf, makeBase, open, serverRows, trackBases } from './bases-helpers';
import { session } from './page-helpers';
import { openSignedIn } from './test-config';

test.use({ viewport: { width: 1500, height: 900 } });

const created = trackBases();
test.afterEach(async ({ page }) => {
  const { token: auth } = await session(page).catch(() => ({ token: '' }));
  if (!auth) return;
  for (const id of created.splice(0)) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: auth } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: auth } });
  }
});

test('cells edited in the grid keep their value when another cell is clicked', async ({ page }) => {
  await openSignedIn(page, '/');
  const opts = [{ id: 'o1', name: 'Blog' }, { id: 'o2', name: 'News' }];
  const id = await makeBase(page, `Grid edits ${Date.now()}`, docOf('f_t', {
    f_t: { name: 'Title', type: 'text' },
    f_n: { name: 'Qty', type: 'number' },
    f_s: { name: 'Kind', type: 'select', config: { options: opts } },
    f_m: { name: 'Channel', type: 'multiSelect', config: { options: opts } },
    f_d: { name: 'When', type: 'date' },
  }), created);
  await batch(page, id, [{ op: 'create', id: 'rrrrrrrrrrrrrr1', order: 'a0', cells: {} }]);
  await open(page, id);
  const cell = (n: number) => page.locator(`[data-testid="base-grid"] [role="gridcell"][aria-colindex="${n}"]`).first();

  await cell(1).dblclick();
  await page.keyboard.type('Hello');
  await cell(3).click();
  await cell(2).dblclick();
  await page.keyboard.type('42');
  await cell(4).click();
  await cell(5).dblclick();
  await page.locator('input[type="date"]').fill('2026-03-14');
  await cell(1).click();
  await cell(4).dblclick();
  await page.getByRole('option', { name: /Blog/ }).click();
  await cell(2).click();

  await expect.poll(async () => (await serverRows(page, id))[0]?.data, { timeout: 10_000 }).toEqual({ f_t: 'Hello', f_n: 42, f_d: '2026-03-14', f_m: ['o1'] });
});
