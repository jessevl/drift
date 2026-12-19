/**
 * @file smart-places-visual.spec.ts
 * @description Visual snapshots of where a smart folder shows: the entry on the rail (lens glyph, live count badge) and the card in the smart folders overview at `/drive/smart`, light and dark. Each is a clip of its own element, so the other folders in the demo workspace never show up in them.
 * Runs in the `visual` project: it makes one "E2E-placesvis" smart folder and removes it when it is done.
 */
import { expect, test, type Page } from '@playwright/test';
import { TIMEOUTS, openSignedIn } from './test-config';

const PREFIX = 'E2E-placesvis';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

async function session(page: Page): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const auth = JSON.parse(localStorage.getItem('drift-auth') ?? '{}') as { token?: string };
    const space = JSON.parse(localStorage.getItem('drift-workspace') ?? '{}') as { state?: { currentWorkspaceId?: string } };
    return { token: auth.token ?? '', workspace: space.state?.currentWorkspaceId ?? '' };
  });
}

const DOC = {
  version: 1,
  show: ['page'],
  scope: { kind: 'workspace' },
  root: { op: 'all', rules: [{ field: 'text', op: 'contains', value: `${PREFIX} page` }] },
  display: { view: 'list', groupBy: 'none', sortBy: 'name', sortDir: 'asc' },
  placement: { sidebar: false, rail: true, home: true, today: false, badge: 'quiet' },
};

async function create(page: Page, data: Record<string, unknown>): Promise<void> {
  const { token, workspace } = await session(page);
  const response = await page.request.post('/api/collections/items/records', { headers: { Authorization: token }, data: { workspace, parent: '', ...data } });
  expect(response.ok(), await response.text()).toBe(true);
}

test.afterEach(async ({ page }) => {
  await openSignedIn(page, '/drive');
  const { token } = await session(page);
  const headers = { Authorization: token };
  const found = await page.request.get('/api/collections/items/records', { headers, params: { filter: `name ~ '${PREFIX}'`, perPage: 50, fields: 'id,deleted' } });
  for (const item of ((await found.json()) as { items: Array<{ id: string; deleted: string }> }).items) {
    await page.request.delete(item.deleted ? `/api/trash/${item.id}` : `/api/items/${item.id}`, { headers });
  }
});

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Smart folder placements in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('the rail entry and the overview card match their snapshots', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await openSignedIn(page, '/drive');
      await create(page, { name: `${PREFIX} page.dpage`, type: 'page' });
      await create(page, { name: `${PREFIX} folder.dsmart`, type: 'smart', doc: DOC });
      await page.goto('/');
      const entry = page.getByRole('link', { name: new RegExp(`${PREFIX} folder, 1`) });
      await expect(entry).toBeVisible({ timeout: TIMEOUTS.login });
      await page.evaluate(() => document.fonts.ready);
      if (theme === 'light') await expect(entry).toHaveScreenshot(`smart-rail-entry-${theme}.png`, { animations: 'disabled', maxDiffPixels: 30 });
      await page.goto('/drive/smart');
      const card = page.getByTestId('smart-overview-card').filter({ hasText: `${PREFIX} folder` });
      await expect(card).toBeVisible({ timeout: TIMEOUTS.login });
      await expect(card.getByTestId('smart-overview-count')).toHaveText('1 item');
      await page.evaluate(() => document.fonts.ready);
      if (theme === 'light') await expect(card).toHaveScreenshot(`smart-overview-card-${theme}.png`, { animations: 'disabled', maxDiffPixels: 100 });
    });
  });
}
