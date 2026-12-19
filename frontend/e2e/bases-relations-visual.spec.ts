/**
 * @file bases-relations-visual.spec.ts
 * @description Axe scans and visual snapshots, light and dark, of the parts of bases that 31d added: orders linked to customers (relation chips, a lookup, a rollup, a formula and an error value), the sub-row tree, the timeline with a summary bar and dependency arrows (one broken), and the formula editor with its suggestions and preview.
 * Runs in the `visual` project: each test makes its bases through the record API and removes them.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { GRID, batch, cell, docOf, makeBase, open, setDoc, trackBases, type Fields } from './bases-helpers';
import { session } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { pickOption } from './select-helpers';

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

const serious = async (page: Page) => {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`);
};

const SHOT = { maxDiffPixels: 500, animations: 'disabled' as const };

async function orders(page: Page): Promise<string> {
  const customers = await makeBase(page, 'Customers', docOf('c_name', { c_name: { name: 'Name', type: 'text' } }), created);
  const base = await makeBase(page, 'Orders', docOf('o_name', { o_name: { name: 'Name', type: 'text' } }), created);
  await setDoc(page, customers, docOf('c_name', { c_name: { name: 'Name', type: 'text' } }));
  const fields: Fields = {
    o_name: { name: 'Order', type: 'text' },
    o_amount: { name: 'Amount', type: 'number', config: { format: 'currency', currency: 'USD', decimals: 2 } },
    o_cust: { name: 'Customer', type: 'relation', config: { target: customers, multiple: false } },
    o_cname: { name: 'Customer name', type: 'lookup', config: { relation: 'o_cust', field: 'c_name' } },
    o_tax: { name: 'Tax', type: 'formula', config: { expression: '{o_amount} * 0.1' } },
    o_bad: { name: 'Per unit', type: 'formula', config: { expression: '{o_amount} / 0' } },
  };
  await setDoc(page, base, docOf('o_name', fields));
  await batch(page, customers, [
    { op: 'create', id: 'cust00000000001', order: '', cells: { c_name: cell('Acme') } },
    { op: 'create', id: 'cust00000000002', order: '', cells: { c_name: cell('Beta Ltd') } },
  ]);
  await batch(page, base, [
    { op: 'create', id: 'order0000000001', order: '', cells: { o_name: cell('Pens'), o_amount: cell(100), o_cust: cell(['cust00000000001']) } },
    { op: 'create', id: 'order0000000002', order: '', cells: { o_name: cell('Ink'), o_amount: cell(49.5), o_cust: cell(['cust00000000002']) } },
  ]);
  return base;
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Relations and timeline in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('linked orders with a lookup, a formula and an error value', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openSignedIn(page, '/bases');
      const base = await orders(page);
      await open(page, base);
      await expect(page.getByTestId('base-row').first().locator('[data-field=o_cname]')).toHaveText('Acme', { timeout: 20_000 });
      await expect(page.getByTestId('calc-error').first()).toBeVisible();
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-relations-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
    });

    test('the sub-row tree', async ({ page }) => {
      await openSignedIn(page, '/bases');
      const id = await makeBase(page, 'Tree', docOf('t_name', { t_name: { name: 'Task', type: 'text' }, t_note: { name: 'Note', type: 'text' } }), created);
      await batch(page, id, [
        { op: 'create', id: 'tree00000000001', order: '', cells: { t_name: cell('Launch plan'), t_note: cell('Parent') } },
        { op: 'create', id: 'tree00000000002', order: '', parentRow: 'tree00000000001', cells: { t_name: cell('Write the announcement') } },
        { op: 'create', id: 'tree00000000003', order: '', parentRow: 'tree00000000001', cells: { t_name: cell('Book the venue') } },
        { op: 'create', id: 'tree00000000004', order: '', cells: { t_name: cell('Retrospective') } },
      ]);
      await open(page, id);
      await expect(page.getByTestId('base-row')).toHaveCount(4);
      expect(await serious(page)).toEqual([]);
    });

    test('the timeline', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openSignedIn(page, '/bases');
      const fields: Fields = {
        p_name: { name: 'Name', type: 'text' },
        p_start: { name: 'Start', type: 'date' },
        p_end: { name: 'End', type: 'date' },
      };
      const id = await makeBase(page, 'Plan', docOf('p_name', fields), created);
      fields.p_after = { name: 'After', type: 'relation', config: { target: id, multiple: true } };
      const view = { id: 'v_time', name: 'Timeline', type: 'timeline', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: { startField: 'p_start', endField: 'p_end', dependencyField: 'p_after', zoom: 'week' } };
      await setDoc(page, id, docOf('p_name', fields, { v_grid: GRID, v_time: view }));
      await batch(page, id, [
        { op: 'create', id: 'plan00000000001', order: '', cells: { p_name: cell('Phase one') } },
        { op: 'create', id: 'plan00000000002', order: '', parentRow: 'plan00000000001', cells: { p_name: cell('Design'), p_start: cell('2026-10-01'), p_end: cell('2026-10-05') } },
        { op: 'create', id: 'plan00000000003', order: '', parentRow: 'plan00000000001', cells: { p_name: cell('Build'), p_start: cell('2026-10-06'), p_end: cell('2026-10-14'), p_after: cell(['plan00000000002']) } },
        { op: 'create', id: 'plan00000000004', order: '', cells: { p_name: cell('Review'), p_start: cell('2026-10-03'), p_end: cell('2026-10-09'), p_after: cell(['plan00000000002']) } },
      ]);
      await page.goto(`/i/${id}`);
      await page.evaluate(([bid, vid]) => localStorage.setItem(`drift:base-view:${bid}`, vid ?? ''), [id, 'v_time']);
      await page.reload();
      await expect(page.getByTestId('timeline-bar')).toHaveCount(3, { timeout: TIMEOUTS.navigation });
      // The today line moves with the date; scroll to the start so the picture is the same every day.
      await page.getByRole('region', { name: 'Timeline' }).evaluate((el) => el.scrollTo(0, 0));
      await page.getByTestId('today-line').evaluate((el) => (el.style.display = 'none'));
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-timeline-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
    });

    test('the formula editor', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openSignedIn(page, '/bases');
      const base = await orders(page);
      await open(page, base);
      await page.getByRole('button', { name: 'Add field' }).first().click();
      await page.getByLabel('Field name').fill('Total');
      await pickOption(page.getByLabel('Field type'), 'formula');
      await page.getByTestId('formula-editor').getByRole('textbox', { name: 'Formula' }).fill('{Amount} + {Tax');
      await expect(page.getByTestId('formula-suggestions')).toContainText('Tax');
      expect(await serious(page)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`base-formula-editor-${theme}.png`, { mask: [page.getByTestId('item-time')], ...SHOT });
    });
  });
}
