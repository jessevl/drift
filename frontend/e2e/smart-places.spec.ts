/**
 * @file smart-places.spec.ts
 * @description End-to-end tests of where a smart folder shows: an entry on the rail with its live count, the overview's card, and a drop of items on its Drive row (which tags them, with Undo).
 * Every item is named "E2E-places ..." and removed when the test ends.
 */
import { dragTo } from './drag-helpers';
import { expect, test, type Page } from '@playwright/test';
import { TIMEOUTS, openSignedIn } from './test-config';

const PREFIX = 'E2E-places';
const TAG = 'e2eplacesmark';

async function session(page: Page): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const auth = JSON.parse(localStorage.getItem('drift-auth') ?? '{}') as { token?: string };
    const space = JSON.parse(localStorage.getItem('drift-workspace') ?? '{}') as { state?: { currentWorkspaceId?: string } };
    return { token: auth.token ?? '', workspace: space.state?.currentWorkspaceId ?? '' };
  });
}

async function create(page: Page, data: Record<string, unknown>): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post('/api/collections/items/records', { headers: { Authorization: token }, data: { workspace, parent: '', ...data } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

const DOC = {
  version: 1,
  show: [],
  scope: { kind: 'workspace' },
  root: { op: 'all', rules: [{ field: 'tag', op: 'has_any', value: [TAG] }] },
  display: { view: 'list', groupBy: 'none', sortBy: 'modified', sortDir: 'desc' },
  placement: { sidebar: false, rail: true, home: true, today: false, badge: 'quiet' },
};

test.describe.configure({ mode: 'serial' });

test.afterEach(async ({ page }) => {
  await openSignedIn(page, '/drive');
  const { token } = await session(page);
  const items = await page.request.get('/api/collections/items/records', { headers: { Authorization: token }, params: { filter: `name ~ '${PREFIX}'`, perPage: 100, fields: 'id,deleted,deletedRoot' } });
  for (const item of ((await items.json()) as { items: Array<{ id: string; deleted: string }> }).items) {
    await page.request.delete(item.deleted ? `/api/trash/${item.id}` : `/api/items/${item.id}`, { headers: { Authorization: token } });
  }
});

async function seed(page: Page): Promise<void> {
  await openSignedIn(page, '/drive');
  await create(page, { name: `${PREFIX} tagged.dpage`, type: 'page', tags: [TAG] });
  await create(page, { name: `${PREFIX} loose.dpage`, type: 'page' });
  await create(page, { name: `${PREFIX} marked.dsmart`, type: 'smart', doc: DOC });
}

test('a smart folder placed on the rail shows its live count, the overview lists it, Home has no section, and a drop on its Drive row tags the item', async ({ page }) => {
  await seed(page);
  await page.goto('/');

  // The rail entry: a link with the count in its name.
  const rail = page.getByTestId('rail-smart-entry').filter({ hasText: '' }).first();
  const entry = page.getByRole('link', { name: new RegExp(`${PREFIX} marked, 1`) });
  await expect(entry).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(rail).toBeVisible();

  // Home has no smart folders section; the overview lists the folder as a card with its count and its placement.
  await expect(page.getByTestId('home-smart')).toHaveCount(0);
  await page.goto('/drive/smart');
  const card = page.getByTestId('smart-overview-card').filter({ hasText: `${PREFIX} marked` });
  await expect(card).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(card.getByTestId('smart-overview-count')).toContainText('1');
  await expect(card.getByTestId('smart-overview-places')).toContainText('Rail');

  // Drop the loose page on the smart folder's Drive row.
  // Home does not list the root: the rows are the Drive's.
  await page.goto('/drive');
  const loose = page.getByRole('row', { name: new RegExp(`${PREFIX} loose`) });
  const target = page.getByRole('row', { name: new RegExp(`${PREFIX} marked`) });
  await expect(loose).toBeVisible({ timeout: TIMEOUTS.login });
  // The row takes drops once the folder's rules are loaded, which is when its match count appears.
  await expect(target).toContainText('1 match', { timeout: TIMEOUTS.login });
  await dragTo(page, loose, target);
  await expect(page.getByText(/now matches? .*marked/)).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(page.getByRole('link', { name: new RegExp(`${PREFIX} marked, 2`) })).toBeVisible({ timeout: TIMEOUTS.login });
});

// A test of its own: the toast lives 4 s and the rail count follows the server, so waiting for the count before
// pressing Undo (as the first test does) would race the toast.
test('Undo on the drop toast takes the tag off again', async ({ page }) => {
  await seed(page);
  await page.goto('/drive');
  const loose = page.getByRole('row', { name: new RegExp(`${PREFIX} loose`) });
  const target = page.getByRole('row', { name: new RegExp(`${PREFIX} marked`) });
  await expect(loose).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(target).toContainText('1 match', { timeout: TIMEOUTS.login });
  const { token } = await session(page);
  const tagsOfLoose = async (): Promise<string[]> => {
    const found = await page.request.get('/api/collections/items/records', { headers: { Authorization: token }, params: { filter: `name ~ '${PREFIX} loose' && deleted = ''`, fields: 'tags' } });
    return ((await found.json()) as { items: Array<{ tags: string[] }> }).items[0]?.tags ?? [];
  };
  await dragTo(page, loose, target);
  await expect.poll(tagsOfLoose, { timeout: TIMEOUTS.login }).toContain(TAG);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(tagsOfLoose, { timeout: TIMEOUTS.login }).not.toContain(TAG);
});
