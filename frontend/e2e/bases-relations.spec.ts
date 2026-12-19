/**
 * @file bases-relations.spec.ts
 * @description End-to-end tests of formulas, relations, lookups, rollups, parent-child rows and the timeline against the real backend: a formula field made in the UI from the side panel's new-field form and edited there (live preview, errors, a rejected circle), orders linked to customers across two bases (chips, lookup, reverse field, rollup that follows an edit, the record picker, a deleted customer cleaned from its orders), the sub-row tree, and the timeline (bars, summary bars, dependency arrows, dragging a bar writes the dates). Each test removes the bases it made.
 * Runs in the `chromium` project.
 */
import { expect, test, type Page } from '@playwright/test';
import { session } from './page-helpers';
import { GRID, batch, cell, clock, docOf, makeBase, open, serverRows, setDoc, trackBases, type Fields } from './bases-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { pickOption } from './select-helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1500, height: 900 } });

const created = trackBases();
test.afterEach(async ({ page }) => {
  const { token } = await session(page).catch(() => ({ token: '' }));
  if (!token) return;
  for (const id of created.splice(0)) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
  }
});

const rowNamed = (page: Page, text: string) => page.getByTestId('base-row').filter({ hasText: text });

test('a formula field made in the UI: live preview, values, an error value, and a circle is refused', async ({ page }) => {
  await openSignedIn(page, '/bases');
  await page.getByTestId('template-budget').click();
  await page.waitForURL(/\/i\/[^/?]+/, { timeout: TIMEOUTS.navigation });
  created.push(/\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '');
  await expect(page.getByTestId('base-grid')).toBeVisible({ timeout: TIMEOUTS.navigation });

  await page.getByRole('button', { name: 'Add field' }).first().click();
  await page.getByLabel('Field name').fill('Tax');
  await pickOption(page.getByLabel('Field type'), 'formula');
  const editor = page.getByTestId('formula-editor');
  await editor.getByRole('textbox', { name: 'Formula' }).fill('{Amount} * 0.1');
  await expect(page.getByTestId('formula-status')).toHaveText('The formula is valid.');
  await expect(page.getByTestId('formula-preview')).toContainText('Row 1');
  await page.getByRole('button', { name: 'Create field' }).click();
  await expect(page.getByRole('columnheader', { name: /Tax/ })).toBeVisible();
  const rent = rowNamed(page, 'Rent').first();
  await expect(rent.locator('[data-testid=base-cell]').last()).toHaveText('145');

  // An error value shows as #ERROR with the message as its tooltip.
  await page.getByRole('button', { name: 'Add field' }).first().click();
  await page.getByLabel('Field name').fill('Broken');
  await pickOption(page.getByLabel('Field type'), 'formula');
  await page.getByTestId('formula-editor').getByRole('textbox', { name: 'Formula' }).fill('{Amount} / 0');
  await page.getByRole('button', { name: 'Create field' }).click();
  await expect(rent.getByTestId('calc-error')).toHaveText('#ERROR');

  // Autocomplete offers field names after "{".
  await page.getByRole('button', { name: 'Add field' }).first().click();
  await pickOption(page.getByLabel('Field type'), 'formula');
  const box = page.getByTestId('formula-editor').getByRole('textbox', { name: 'Formula' });
  await box.fill('{Amo');
  await expect(page.getByTestId('formula-suggestions')).toContainText('Amount');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('{Amount}');
  await page.keyboard.press('Escape');

  // Editing the formula so that it reads itself through another field is refused with an explanation. "Edit field…"
  // in the header's small menu opens the field in the side panel.
  await page.getByRole('button', { name: 'Tax menu' }).click();
  await page.getByRole('menuitem', { name: 'Edit field…' }).click();
  const panel = page.getByTestId('field-panel');
  await expect(panel.getByTestId('field-panel-title')).toHaveText('Tax');
  await panel.getByRole('textbox', { name: 'Formula' }).fill('{Broken} + 1');
  await expect(panel.getByTestId('save-field-config')).toBeEnabled();
  await panel.getByTestId('save-field-config').click();
  // Saved: the panel stays on the field with nothing left to save.
  await expect(panel.getByTestId('save-field-config')).toBeDisabled();
  // Another field opens in its place.
  await page.getByRole('button', { name: 'Broken menu' }).click();
  await page.getByRole('menuitem', { name: 'Edit field…' }).click();
  await expect(panel.getByTestId('field-panel-title')).toHaveText('Broken');
  await panel.getByRole('textbox', { name: 'Formula' }).fill('{Tax} + 1');
  await expect(panel.getByTestId('formula-status')).toContainText('circle');
  await expect(panel.getByTestId('save-field-config')).toBeDisabled();
});

test('orders linked to customers: chips, lookup, reverse field, rollup that follows edits, the picker, and a deleted customer', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const customers = await makeBase(page, 'Customers e2e', docOf('c_name', { c_name: { name: 'Name', type: 'text' } }), created);
  const orders = await makeBase(page, 'Orders e2e', docOf('o_name', { o_name: { name: 'Name', type: 'text' } }), created);
  await setDoc(
    page,
    customers,
    docOf('c_name', {
      c_name: { name: 'Name', type: 'text' },
      c_orders: { name: 'Orders', type: 'relation', config: { target: orders, reverseOf: 'o_cust', multiple: true } },
      c_total: { name: 'Total', type: 'rollup', config: { relation: 'c_orders', field: 'o_amount', agg: 'sum' } },
    }),
  );
  await setDoc(
    page,
    orders,
    docOf('o_name', {
      o_name: { name: 'Name', type: 'text' },
      o_amount: { name: 'Amount', type: 'number' },
      o_cust: { name: 'Customer', type: 'relation', config: { target: customers, multiple: false } },
      o_cname: { name: 'Customer name', type: 'lookup', config: { relation: 'o_cust', field: 'c_name' } },
      o_tax: { name: 'Tax', type: 'formula', config: { expression: '{o_amount} * 0.1' } },
    }),
  );
  await batch(page, customers, [
    { op: 'create', id: 'cust00000000001', order: '', cells: { c_name: cell('Acme') } },
    { op: 'create', id: 'cust00000000002', order: '', cells: { c_name: cell('Beta Ltd') } },
  ]);
  await batch(page, orders, [
    { op: 'create', id: 'order0000000001', order: '', cells: { o_name: cell('Pens'), o_amount: cell(100), o_cust: cell(['cust00000000001']) } },
    { op: 'create', id: 'order0000000002', order: '', cells: { o_name: cell('Ink'), o_amount: cell(50), o_cust: cell(['cust00000000001']) } },
  ]);

  // The server computed the lookup, the formula, and the customer's reverse field and total.
  await expect.poll(async () => (await serverRows(page, customers)).find((r) => r.id === 'cust00000000001')?.calc.c_total, { timeout: 20_000 }).toBe(150);

  await open(page, orders);
  const pens = rowNamed(page, 'Pens');
  await expect(pens.locator('[data-field=o_cust]')).toContainText('Acme');
  await expect(pens.locator('[data-field=o_cname]')).toHaveText('Acme');
  await expect(pens.locator('[data-field=o_tax]')).toHaveText('10');

  // Editing the amount: the formula shows at once, and the customer's rollup follows on the server.
  await pens.locator('[data-field=o_amount]').dblclick();
  await page.keyboard.type('250');
  await page.keyboard.press('Enter');
  await expect(pens.locator('[data-field=o_tax]')).toHaveText('25');
  await expect.poll(async () => (await serverRows(page, customers)).find((r) => r.id === 'cust00000000001')?.calc.c_total, { timeout: 20_000 }).toBe(300);

  // The record picker moves the order to another customer.
  await pens.locator('[data-field=o_cust]').click();
  await page.keyboard.press('F2');
  await page.getByLabel('Search related rows').fill('Beta');
  await page.getByRole('option', { name: 'Beta Ltd' }).click();
  await expect(pens.locator('[data-field=o_cust]')).toContainText('Beta Ltd');
  await expect(pens.locator('[data-field=o_cname]')).toHaveText('Beta Ltd', { timeout: 20_000 });
  await expect.poll(async () => (await serverRows(page, customers)).find((r) => r.id === 'cust00000000002')?.calc.c_total, { timeout: 20_000 }).toBe(250);

  // The customers base shows the reverse field and the rollup.
  await open(page, customers);
  await expect(rowNamed(page, 'Acme').locator('[data-field=c_orders]')).toContainText('Ink');
  await expect(rowNamed(page, 'Acme').locator('[data-field=c_total]')).toHaveText('50');

  // Deleting a customer removes it from the orders that linked to it.
  await batch(page, customers, [{ op: 'delete', id: 'cust00000000002', hlc: clock(1000) }]);
  await expect
    .poll(async () => (await serverRows(page, orders)).find((r) => r.id === 'order0000000001')?.data.o_cust, { timeout: 20_000 })
    .toBeUndefined();
  const { token } = await session(page);
  const links = await page.request.post(`/api/bases/${orders}/query`, { headers: { Authorization: token }, data: { limit: 5 } });
  expect(links.ok()).toBe(true);
  await open(page, orders);
  await expect(rowNamed(page, 'Pens').locator('[data-field=o_cust]')).toHaveText('', { timeout: 20_000 });
});

test('sub-rows show as a tree that can be collapsed', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const id = await makeBase(page, 'Tree e2e', docOf('t_name', { t_name: { name: 'Name', type: 'text' } }), created);
  await batch(page, id, [
    { op: 'create', id: 'tree00000000001', order: '', cells: { t_name: cell('Parent') } },
    { op: 'create', id: 'tree00000000002', order: '', parentRow: 'tree00000000001', cells: { t_name: cell('Child') } },
    { op: 'create', id: 'tree00000000003', order: '', cells: { t_name: cell('Other') } },
  ]);
  await open(page, id);
  await expect(page.getByTestId('base-row')).toHaveCount(3);
  await expect(page.getByTestId('base-row').nth(1)).toContainText('Child');
  await page.getByTestId('toggle-subrows').click();
  await expect(page.getByTestId('base-row')).toHaveCount(2);
  await page.getByTestId('toggle-subrows').click();

  // Add a sub-row under "Other" from its row header.
  await rowNamed(page, 'Other').hover();
  await rowNamed(page, 'Other').getByTestId('add-subrow').click();
  await expect(page.getByTestId('base-row')).toHaveCount(4);
  await expect.poll(async () => (await serverRows(page, id)).filter((r) => (r as unknown as { parentRow?: string }).parentRow === 'tree00000000003').length, { timeout: 20_000 }).toBe(1);
});

test('timeline: bars, a summary bar for a parent, dependency arrows, and dragging a bar writes the dates', async ({ page }) => {
  await openSignedIn(page, '/bases');
  const fields: Fields = {
    p_name: { name: 'Name', type: 'text' },
    p_start: { name: 'Start', type: 'date' },
    p_end: { name: 'End', type: 'date' },
    p_after: { name: 'After', type: 'relation', config: { target: 'SELF', multiple: true } },
  };
  const id = await makeBase(page, 'Plan e2e', docOf('p_name', { p_name: fields.p_name as never }), created);
  fields.p_after = { name: 'After', type: 'relation', config: { target: id, multiple: true } };
  const timeline = { id: 'v_time', name: 'Timeline', type: 'timeline', filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config: { startField: 'p_start', endField: 'p_end', dependencyField: 'p_after', zoom: 'week' } };
  await setDoc(page, id, docOf('p_name', fields, { v_grid: GRID, v_time: timeline }));
  await batch(page, id, [
    { op: 'create', id: 'plan00000000001', order: '', cells: { p_name: cell('Phase') } },
    { op: 'create', id: 'plan00000000002', order: '', parentRow: 'plan00000000001', cells: { p_name: cell('Design'), p_start: cell('2026-10-01'), p_end: cell('2026-10-05') } },
    { op: 'create', id: 'plan00000000003', order: '', parentRow: 'plan00000000001', cells: { p_name: cell('Build'), p_start: cell('2026-10-06'), p_end: cell('2026-10-12'), p_after: cell(['plan00000000002']) } },
    { op: 'create', id: 'plan00000000004', order: '', cells: { p_name: cell('Review'), p_start: cell('2026-10-03'), p_end: cell('2026-10-08'), p_after: cell(['plan00000000002']) } },
  ]);
  await page.goto(`/i/${id}`);
  await page.evaluate((vid) => localStorage.setItem(`drift:base-view:${new URL(location.href).pathname.split('/').pop()}`, vid), 'v_time');
  await page.reload();
  await expect(page.getByTestId('timeline')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByTestId('timeline-bar')).toHaveCount(3);
  await expect(page.getByTestId('timeline-summary')).toHaveCount(1);
  await expect(page.getByTestId('dependency')).toHaveCount(1); // Design -> Build
  await expect(page.getByTestId('dependency-broken')).toHaveCount(1); // Design -> Review starts too early

  // Drag "Design" two days later (14 px a day at the week zoom).
  const bar = page.getByTestId('timeline-bar').filter({ hasText: 'Design' });
  const box = await bar.boundingBox();
  if (!box) throw new Error('The Design bar is not on screen');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 14, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + 28, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => (await serverRows(page, id)).find((r) => r.id === 'plan00000000002')?.data.p_start, { timeout: 20_000 })
    .toBe('2026-10-03');
  expect((await serverRows(page, id)).find((r) => r.id === 'plan00000000002')?.data.p_end).toBe('2026-10-07');

  // The zoom persists in the view.
  await page.getByRole('button', { name: 'month', exact: true }).click();
  await expect(page.getByRole('button', { name: 'month', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
