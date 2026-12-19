/**
 * @file smart-visual.spec.ts
 * @description The axe scan and visual snapshots of the smart folder editor (the SmartBuilder board) and the saved view, light and dark. The dates on the rows are relative to today, so the rows (their dates change width from day to day) are masked; the sidebar counts depend on the other specs' data, so they are masked too, and the preview sorts by name because the three pages share a modified time (ties have no defined order).
 * Runs in the `visual` project: it makes "E2E-smartvis" items and removes them when it is done.
 */
import { settleFonts } from './visual-helpers';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cleanUp } from './tasks-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';

const PREFIX = 'E2E-smartvis';

test.describe.configure({ mode: 'serial' });
test.use({ timezoneId: 'UTC', viewport: { width: 1440, height: 900 } });

async function session(page: Page): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const auth = JSON.parse(localStorage.getItem('drift-auth') ?? '{}') as { token?: string };
    const space = JSON.parse(localStorage.getItem('drift-workspace') ?? '{}') as { state?: { currentWorkspaceId?: string } };
    return { token: auth.token ?? '', workspace: space.state?.currentWorkspaceId ?? '' };
  });
}

const DOC = {
  version: 1,
  show: ['file', 'page'],
  scope: { kind: 'workspace' },
  root: { op: 'all', rules: [{ field: 'modified', op: 'is_this_week' }, { field: 'text', op: 'contains', value: PREFIX }] },
  display: { view: 'list', groupBy: 'none', sortBy: 'name', sortDir: 'asc' },
  placement: { sidebar: true, rail: true, home: false, today: false, badge: 'attention' },
};

async function seed(page: Page): Promise<string> {
  await openSignedIn(page, '/drive');
  const { token, workspace } = await session(page);
  for (const name of ['Call plumber about the leak', 'Send logo directions', 'Order tiles']) {
    const made = await page.request.post('/api/collections/items/records', { headers: { Authorization: token }, data: { workspace, parent: '', name: `${PREFIX} ${name}.dpage`, type: 'page' } });
    expect(made.ok(), await made.text()).toBe(true);
  }
  const response = await page.request.post('/api/collections/items/records', { headers: { Authorization: token }, data: { workspace, parent: '', name: `${PREFIX} Needs me this week.dsmart`, type: 'smart', doc: DOC } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

test.afterEach(async ({ page }) => {
  await openSignedIn(page, '/drive');
  await cleanUp(page, PREFIX);
  const { token } = await session(page);
  const headers = { Authorization: token };
  const live = await page.request.get('/api/collections/items/records', { headers, params: { filter: `name ~ '${PREFIX}' && deleted = ''`, perPage: 50, fields: 'id' } });
  for (const item of ((await live.json()) as { items: Array<{ id: string }> }).items) await page.request.delete(`/api/items/${item.id}`, { headers });
  const trashed = await page.request.get('/api/collections/items/records', { headers, params: { filter: `name ~ '${PREFIX}' && deleted != '' && deletedRoot = id`, perPage: 50, fields: 'id' } });
  for (const item of ((await trashed.json()) as { items: Array<{ id: string }> }).items) await page.request.delete(`/api/trash/${item.id}`, { headers });
});

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Smart folder in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('the rules sheet and the full editor match their snapshots and has no serious accessibility problems', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      const id = await seed(page);
      await page.goto(`/i/${id}`);
      await page.getByRole('button', { name: 'Edit rules' }).first().click();
      const sheet = page.getByTestId('smart-rules-sheet');
      await expect(sheet).toBeVisible({ timeout: TIMEOUTS.login });
      await settleFonts(page);
      if (theme === 'light') await expect(sheet).toHaveScreenshot(`smart-rules-sheet-${theme}.png`, {
        mask: [sheet.getByRole('status'), page.getByTestId('smart-count'), page.getByLabel('Status', { exact: true })],
        maxDiffPixels: 300,
        animations: 'disabled',
      });
      await sheet.getByRole('button', { name: 'Open full editor' }).click();
      const editor = page.getByTestId('smart-editor');
      await expect(editor.getByText('Preview · 3 matches')).toBeVisible({ timeout: TIMEOUTS.login });
      await settleFonts(page);
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join('; ')})`)).toEqual([]);
      if (theme === 'light') await expect(page).toHaveScreenshot(`smart-editor-${theme}.png`, {
        mask: [page.getByTestId('smart-count'), page.getByLabel('Status', { exact: true }), page.getByTestId('smart-row'), page.getByLabel('Name of the smart folder')],
        maxDiffPixels: 300,
        animations: 'disabled',
      });
    });

    test('the saved view lists the live matches', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      const id = await seed(page);
      await page.goto(`/i/${id}`);
      await expect(page.getByTestId('smart-row')).toHaveCount(3, { timeout: TIMEOUTS.login });
      await settleFonts(page);
      if (theme === 'light') await expect(page).toHaveScreenshot(`smart-view-${theme}.png`, {
        mask: [page.getByTestId('smart-count'), page.getByLabel('Status', { exact: true }), page.getByTestId('smart-row'), page.getByRole('heading', { level: 1 })],
        maxDiffPixels: 300,
        animations: 'disabled',
      });
    });
  });
}
