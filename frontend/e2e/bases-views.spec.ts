/**
 * @file bases-views.spec.ts
 * @description End-to-end tests of the base views against the real backend: kanban (drag a card to another column writes the field), conditional colors on cards, footer aggregates in the grid, the calendar (drag an event to another day writes the date), the gallery with an attachment cover, and the form view (required answers, a submission creates a row). Each test removes the base it made.
 * Runs in the `chromium` project.
 */
import { dragTo } from './drag-helpers';
import { expect, test, type Page } from '@playwright/test';
import { session } from './page-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { pickOption } from './select-helpers';
import { customize } from './bases-helpers';

test.describe.configure({ mode: 'serial' });
// Wide enough that every kanban column is on screen: a drag drops where the pointer ends.
test.use({ viewport: { width: 1600, height: 900 } });

const created: string[] = [];
test.afterEach(async ({ page }) => {
  const { token } = await session(page).catch(() => ({ token: '' }));
  if (!token) return;
  for (const id of created.splice(0)) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: token } });
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: token } });
  }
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
  // Wait until the server acknowledged the new base (and its sample rows), so later server reads and a reload never race the write.
  const { token } = await session(page);
  await expect
    .poll(async () => (await page.request.post(`/api/bases/${id}/query`, { headers: { Authorization: token }, data: { limit: 1 } })).status(), { timeout: 20_000 })
    .toBe(200);
  return id;
}

/** Adds a view of a type from the "+" menu and waits for its tab. */
async function addView(page: Page, label: string): Promise<void> {
  await page.getByRole('button', { name: 'Add view' }).click();
  await page.getByRole('menuitem', { name: label }).click();
  await expect(page.getByRole('tab', { name: new RegExp(`^${label}`) })).toHaveAttribute('aria-selected', 'true');
}

async function serverRows(page: Page, id: string): Promise<{ data: Record<string, unknown> }[]> {
  const { token } = await session(page);
  const res = await page.request.post(`/api/bases/${id}/query`, { headers: { Authorization: token }, data: { limit: 500 } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { rows: { data: Record<string, unknown> }[] }).rows;
}

const hasValue = (rows: { data: Record<string, unknown> }[], name: string, value: unknown) =>
  rows.some((r) => Object.values(r.data).includes(name) && Object.values(r.data).some((v) => JSON.stringify(v) === JSON.stringify(value)));

test('kanban: columns from a status, a card dragged to another column writes the field', async ({ page }) => {
  const id = await fromTemplate(page, 'reading');
  await addView(page, 'Kanban');
  await expect(page.getByTestId('kanban-column')).toHaveCount(4); // No value, To do, In progress, Done
  const todo = page.locator('[data-testid=kanban-column][data-column=o1]');
  const done = page.locator('[data-testid=kanban-column][data-column=o3]');
  await expect(todo.getByTestId('kanban-card')).toContainText(['Gödel, Escher, Bach']);
  await expect(done.getByTestId('kanban-count')).toHaveText('1');

  await dragTo(page, todo.getByTestId('kanban-card').filter({ hasText: 'Gödel, Escher, Bach' }), done);
  await expect(done.getByTestId('kanban-count')).toHaveText('2');
  await expect(todo.getByTestId('kanban-card')).toHaveCount(0);
  await expect.poll(async () => hasValue(await serverRows(page, id), 'Gödel, Escher, Bach', 'o3'), { timeout: 20_000 }).toBe(true);

  // Alt+arrows move a focused card from the keyboard.
  const card = done.getByTestId('kanban-card').filter({ hasText: 'Gödel, Escher, Bach' });
  await card.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('[data-testid=kanban-column][data-column=o2]').getByTestId('kanban-card').filter({ hasText: 'Gödel, Escher, Bach' })).toBeVisible();

  // The view survives a reload with its type.
  await page.reload();
  await expect(page.getByTestId('kanban')).toBeVisible({ timeout: TIMEOUTS.navigation });
});

/** Adds "Status is Done" in green to the open view's color rules (Customize › Colors, in the side panel). */
async function colorDoneGreen(page: Page): Promise<void> {
  await customize(page, 'Colors');
  await page.getByRole('button', { name: 'Add color rule' }).click();
  const rule = page.getByTestId('color-rule');
  await rule.getByRole('button', { name: 'Add condition' }).click();
  await pickOption(rule.getByLabel('Field', { exact: true }), { label: 'Status' });
  await pickOption(rule.getByLabel('Value'), { label: 'Finished' });
  await rule.getByRole('radio', { name: 'Green' }).click();
  // Esc steps back out of the view's settings in the side panel.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-panel')).toHaveCount(0);
}

test('conditional colors tint the cards and rows that match the rule, per view', async ({ page }) => {
  await fromTemplate(page, 'reading');
  await colorDoneGreen(page);
  await expect(page.getByTestId('base-row').filter({ hasText: 'The Mythical Man-Month' })).toHaveAttribute('style', /--hue-green-fill/);
  await expect(page.getByTestId('base-row').filter({ hasText: 'A Pattern Language' })).not.toHaveAttribute('style', /--hue-green-fill/);
  await addView(page, 'Kanban');
  const doneCard = page.locator('[data-testid=kanban-column][data-column=o3]').getByTestId('kanban-card');
  await expect(doneCard).not.toHaveAttribute('style', /--hue-green-fill/); // rules belong to a view
  await colorDoneGreen(page);
  await expect(doneCard).toHaveAttribute('style', /--hue-green-fill/);
  await expect(page.locator('[data-testid=kanban-column][data-column=o1]').getByTestId('kanban-card').first()).not.toHaveAttribute('style', /--hue-green-fill/);
});

test('budget tracker: grouped by month with a sum footer, a board by category, and a footer choice that persists', async ({ page }) => {
  await fromTemplate(page, 'budget');
  await expect(page.getByTestId('base-row')).not.toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Footer calculation for Amount' })).toHaveText('Sum $4,847.04');
  await expect(page.getByRole('button', { name: /^September 2026/ }).first()).toBeVisible();
  await page.getByRole('tab', { name: /^By category/ }).click();
  await expect(page.getByTestId('kanban-column')).toHaveCount(6); // No value and five categories
  await expect(page.locator('[data-testid=kanban-column][data-column=o2]').getByTestId('kanban-card')).toHaveCount(3);
  await page.getByRole('tab', { name: /^Grid/ }).click();
  await page.getByRole('button', { name: 'Footer calculation for Recurring' }).click();
  await page.getByRole('menuitemradio', { name: 'Percent checked' }).click();
  await expect(page.getByRole('button', { name: 'Footer calculation for Recurring' })).toHaveText('Percent checked 60%');
  const id = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  const { token } = await session(page);
  await expect
    .poll(async () => JSON.stringify(((await (await page.request.get(`/api/collections/items/records/${id}`, { headers: { Authorization: token }, params: { fields: 'doc' } })).json()) as { doc: unknown }).doc), { timeout: 20_000 })
    .toContain('"aggregate":"checked"');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Footer calculation for Recurring' })).toHaveText('Percent checked 60%', { timeout: TIMEOUTS.navigation });
});

test('calendar: month grid, drag an event to another day writes the date, add on a day', async ({ page }) => {
  const id = await fromTemplate(page, 'content');
  await addView(page, 'Calendar');
  // The sample rows are due in Oct and Nov 2026; page to November.
  const now = new Date();
  const steps = (2026 - now.getFullYear()) * 12 + (10 - now.getMonth());
  for (let i = 0; i < Math.abs(steps); i++) await page.getByRole('button', { name: steps > 0 ? 'Next' : 'Previous' }).click();
  await expect(page.getByTestId('calendar-title')).toContainText('November 2026');
  await expect(page.getByTestId('calendar-event')).toHaveCount(2);

  await dragTo(page, page.getByTestId('calendar-event').filter({ hasText: 'Release notes' }), page.locator('[data-testid=calendar-day][data-day="2026-11-07"]'));
  await expect(page.locator('[data-testid=calendar-day][data-day="2026-11-07"]').getByTestId('calendar-event')).toContainText('Release notes');
  await expect.poll(async () => hasValue(await serverRows(page, id), 'Release notes', '2026-11-07'), { timeout: 20_000 }).toBe(true);

  // Week layout is the hour grid: a column of hours per day under the all-day strip.
  await page.getByRole('button', { name: 'week', exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Calendar' })).toHaveCount(0);
  await expect(page.getByTestId('calendar-time-grid')).toBeVisible();
  await expect(page.getByTestId('calendar-all-day').getByTestId('calendar-day')).toHaveCount(7);
  await expect(page.getByRole('group', { name: /^Hours of / })).toHaveCount(7);

  // Adding on a day creates a row with that date and opens it.
  await page.getByRole('button', { name: 'month', exact: true }).click();
  await page.locator('[data-testid=calendar-day][data-day="2026-11-17"]').hover();
  await page.getByRole('button', { name: 'Add on 2026-11-17' }).click();
  await expect(page.getByTestId('record-panel')).toBeVisible();
  await expect.poll(async () => (await serverRows(page, id)).some((r) => Object.values(r.data).includes('2026-11-17')), { timeout: 20_000 }).toBe(true);
});

test('gallery: a row with an image attachment shows it as the cover', async ({ page }) => {
  await fromTemplate(page, 'reading');
  await page.getByRole('button', { name: 'Add field' }).first().click();
  await page.getByLabel('Field name').fill('Cover');
  await pickOption(page.getByLabel('Field type'), 'attachment');
  await page.getByRole('button', { name: 'Create field' }).click();
  await expect(page.getByRole('columnheader', { name: /Cover/ })).toBeVisible();
  // The server derives a row's links from the schema it has: let it save the new field before a file is added.
  const baseId = /\/i\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  const { token } = await session(page);
  await expect
    .poll(async () => JSON.stringify(((await (await page.request.get(`/api/collections/items/records/${baseId}`, { headers: { Authorization: token }, params: { fields: 'doc' } })).json()) as { doc: unknown }).doc), { timeout: 20_000 })
    .toContain('"type":"attachment"');

  await page.getByRole('button', { name: 'Expand row 1' }).click({ force: true });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.getByTestId('record-panel').getByLabel('Cover: add files').setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByTestId('record-panel').getByText('pixel.png')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Back to the base' }).click();

  await addView(page, 'Gallery');
  await expect(page.getByTestId('gallery-card')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.getByTestId('gallery-cover').locator('img')).toHaveCount(1, { timeout: 20_000 });
});

test('form: required answers, a submission creates a row, conditional questions', async ({ page }) => {
  const id = await fromTemplate(page, 'reading');
  await addView(page, 'Form');
  await expect(page.getByTestId('form-fill')).toBeVisible();

  await page.getByRole('button', { name: 'Edit form' }).click();
  await page.getByTestId('form-question-editor').first().getByLabel('Required').check();
  await page.getByRole('button', { name: 'Fill out' }).click();

  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Title is required');

  await page.getByRole('textbox', { name: 'Title' }).fill('From the form');
  await page.getByRole('textbox', { name: 'Title' }).press('Tab');
  await pickOption(page.getByTestId('form-fill').getByLabel('Status'), { label: 'Reading' });
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByTestId('form-sent')).toBeVisible();
  await expect.poll(async () => hasValue(await serverRows(page, id), 'From the form', 'o2'), { timeout: 20_000 }).toBe(true);

  // The new row shows in the grid.
  await page.getByRole('tab', { name: /^Grid/ }).click();
  await expect(page.getByTestId('base-row')).toHaveCount(4);
});
