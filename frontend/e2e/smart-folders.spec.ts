/**
 * @file smart-folders.spec.ts
 * @description End-to-end tests of smart folders against the real backend: building "pages tagged ... " by typing a sentence ("Edit rules" opens a sheet in the side panel, whose "Open full editor" reaches the stage editor), editing the rules in place in that sheet, adjusting a rule, saving, reopening, and finding task list files by their tags (tasks inside a list are Tasks views, not smart folder results).
 * Every item is named "E2E-smart ..." and removed when the test ends.
 */
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, createList } from './tasks-helpers';
import { TIMEOUTS, openSignedIn } from './test-config';
import { createItem as createPageItem, expectCaretInBlock } from './page-helpers';
import { pickOption } from './select-helpers';

const PREFIX = 'E2E-smart';

/** The rail's boat is synced once every change reached the server. */
async function synced(page: Page): Promise<void> {
  await expect(page.getByTestId('sync-dot')).toHaveAttribute('data-state', 'synced', { timeout: 15_000 });
}

// The tests share one prefix and clean it up, so they run one after the other.
test.describe.configure({ mode: 'serial' });

async function session(page: Page): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const auth = JSON.parse(localStorage.getItem('drift-auth') ?? '{}') as { token?: string };
    const space = JSON.parse(localStorage.getItem('drift-workspace') ?? '{}') as { state?: { currentWorkspaceId?: string } };
    return { token: auth.token ?? '', workspace: space.state?.currentWorkspaceId ?? '' };
  });
}

const EMPTY = {
  version: 1,
  show: [],
  scope: { kind: 'workspace' },
  root: { op: 'all', rules: [] },
  display: { view: 'list', groupBy: 'none', sortBy: 'modified', sortDir: 'asc' },
  placement: { sidebar: true, rail: false, home: false, today: false, badge: 'quiet' },
};

async function createPage(page: Page, name: string, tags: string[] = []): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post('/api/collections/items/records', { headers: { Authorization: token }, data: { workspace, parent: '', name, type: 'page', tags } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

async function createSmart(page: Page, name: string, doc: unknown): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post('/api/collections/items/records', { headers: { Authorization: token }, data: { workspace, parent: '', name, type: 'smart', doc } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

test.afterEach(async ({ page }) => {
  await openSignedIn(page, '/drive');
  await cleanUp(page, PREFIX);
  const { token } = await session(page);
  const items = await page.request.get('/api/collections/items/records', { headers: { Authorization: token }, params: { filter: `name ~ '${PREFIX}' && deleted = ''`, perPage: 100, fields: 'id' } });
  for (const item of ((await items.json()) as { items: Array<{ id: string }> }).items) await page.request.delete(`/api/items/${item.id}`, { headers: { Authorization: token } });
  const trashed = await page.request.get('/api/collections/items/records', { headers: { Authorization: token }, params: { filter: `name ~ '${PREFIX}' && deleted != '' && deletedRoot = id`, perPage: 100, fields: 'id' } });
  for (const item of ((await trashed.json()) as { items: Array<{ id: string }> }).items) await page.request.delete(`/api/trash/${item.id}`, { headers: { Authorization: token } });
});

test('build a smart folder from a sentence, save it and reopen it', async ({ page }) => {
  await openSignedIn(page, '/drive');
  const tag = `${PREFIX.toLowerCase()}sent`;
  await createPage(page, `${PREFIX} soon.dpage`, [tag]);
  await createPage(page, `${PREFIX} also soon.dpage`, [tag]);
  await createPage(page, `${PREFIX} untagged.dpage`);
  const id = await createSmart(page, `${PREFIX} tagged.dsmart`, EMPTY);

  await page.goto(`/i/${id}`);
  await page.getByRole('button', { name: 'Edit rules' }).first().click();
  await page.getByTestId('smart-rules-sheet').getByRole('button', { name: 'Open full editor' }).click();
  const editor = page.getByTestId('smart-editor');
  await expect(editor).toBeVisible({ timeout: TIMEOUTS.navigation });

  // The sentence becomes rules: the show chip and the tag rule.
  await editor.getByLabel('Describe what this folder should show').fill(`pages #${tag}`);
  await editor.getByLabel('Describe what this folder should show').press('Enter');
  await expect(editor.getByRole('status')).toContainText('Turned into');
  await expect(editor.getByRole('group', { name: /Rule: Tag has any of/ })).toBeVisible();

  // The preview follows the rules.
  await expect(editor.getByText('Preview · 2 matches')).toBeVisible({ timeout: TIMEOUTS.login });

  await editor.getByRole('button', { name: 'Save smart folder' }).click();
  await synced(page);
  await expect(page.getByTestId('smart-editor')).toHaveCount(0);

  // Reopen: the same matches.
  await page.reload();
  const results = page.getByRole('list', { name: /Matches of/ });
  await expect(results.getByTestId('smart-row')).toHaveCount(2, { timeout: TIMEOUTS.login });
  await expect(page.getByText('Smart folder · 2 matches')).toBeVisible();
});

test('a smart folder for task lists tagged home finds the .dtasks files, not the tasks inside', async ({ page }) => {
  await openSignedIn(page, '/drive');
  const tag = `${PREFIX.toLowerCase()}home`;
  const { token, workspace } = await session(page);
  for (const name of ['Chores', 'Garden']) {
    const made = await page.request.post('/api/collections/items/records', { headers: { Authorization: token }, data: { workspace, parent: '', name: `${PREFIX} ${name}.dtasks`, type: 'tasks', tags: [tag] } });
    expect(made.ok(), await made.text()).toBe(true);
  }
  await createList(page, `${PREFIX} Elsewhere.dtasks`);
  const doc = { ...EMPTY, show: [], root: { op: 'all', rules: [{ field: 'tag', op: 'has_any', value: [tag] }] } };
  const id = await createSmart(page, `${PREFIX} home lists.dsmart`, doc);
  await page.goto(`/i/${id}`);
  const results = page.getByRole('list', { name: /Matches of/ });
  await expect(results.getByTestId('smart-row')).toHaveCount(2, { timeout: TIMEOUTS.login });
  await expect(results).toContainText('Chores');
  await expect(results).toContainText('Garden');
  await expect(results).not.toContainText('Elsewhere');
});

test('an older smart folder with a task rule opens, drops the rule and says where it went', async ({ page }) => {
  await openSignedIn(page, '/drive');
  const tag = `${PREFIX.toLowerCase()}old`;
  await createPage(page, `${PREFIX} old one.dpage`, [tag]);
  const doc = { ...EMPTY, show: ['page', 'task'], root: { op: 'all', rules: [{ field: 'tag', op: 'has_any', value: [tag] }, { field: 'status', op: 'is_not', value: 'done' }] } };
  const id = await createSmart(page, `${PREFIX} old.dsmart`, doc);
  await page.goto(`/i/${id}`);
  await expect(page.getByTestId('smart-task-rules-moved')).toContainText('Task rules moved to Tasks views', { timeout: TIMEOUTS.login });
  await expect(page.getByTestId('smart-task-rules-moved').getByRole('link')).toHaveAttribute('href', /\/tasks/);
  await expect(page.getByRole('list', { name: /Matches of/ }).getByTestId('smart-row')).toHaveCount(1, { timeout: TIMEOUTS.login });
});

test('Edit rules opens the rules as a sheet in the side panel, edited in place with a live count', async ({ page }) => {
  await openSignedIn(page, '/drive');
  await createPage(page, `${PREFIX} sheet one.dpage`);
  await createPage(page, `${PREFIX} sheet two.dpage`);
  const id = await createSmart(page, `${PREFIX} sheet.dsmart`, { ...EMPTY, show: ['page'] });

  await page.goto(`/i/${id}`);
  await page.getByRole('button', { name: 'Edit rules' }).first().click();
  const sheet = page.getByTestId('smart-rules-sheet');
  await expect(sheet).toBeVisible({ timeout: TIMEOUTS.navigation });
  // The stage stays on the saved view; the sheet counts the draft live.
  await expect(page.getByTestId('smart-editor')).toHaveCount(0);
  await expect(sheet.getByRole('status')).toContainText('matches', { timeout: TIMEOUTS.login });

  // Narrow the rules in place: no Save button, the change is saved by itself.
  await pickOption(sheet.getByRole('combobox', { name: '+ Add rule' }), 'text');
  await sheet.getByRole('textbox', { name: 'Text contains' }).fill(`${PREFIX} sheet one`);
  await expect(sheet.getByRole('status')).toContainText('1 match', { timeout: TIMEOUTS.login });
  await expect(sheet.getByRole('button', { name: /^Save/ })).toHaveCount(0);
  await synced(page);

  // Back to Info closes the sheet, and the saved view follows the new rules.
  await sheet.getByRole('button', { name: 'Back to Info' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Smart folder · 1 match')).toBeVisible({ timeout: TIMEOUTS.login });
});

test('a rule that cannot be set up shows in the editor without saving', async ({ page }) => {
  await openSignedIn(page, '/drive');
  const id = await createSmart(page, `${PREFIX} editing.dsmart`, EMPTY);
  await page.goto(`/i/${id}`);
  await page.getByRole('button', { name: 'Edit rules' }).first().click();
  await page.getByTestId('smart-rules-sheet').getByRole('button', { name: 'Open full editor' }).click();
  const editor = page.getByTestId('smart-editor');
  await pickOption(editor.getByRole('combobox', { name: '+ Add rule' }), 'tag');
  await expect(editor.getByRole('group', { name: 'Rule: Tag has any of' })).toBeVisible();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  // Unsaved changes ask first.
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByTestId('smart-editor')).toHaveCount(0);
});

// This one makes the "Smart folders" system folder, which stays in a workspace for good: it runs in a workspace of its own (made here and deleted at the end), so the demo workspace the snapshots show never has it.
test.describe('in a workspace of its own', () => {
  test('save a search with ⌘S, find it in the sidebar with a count and in Drive with a chip', async ({ page }) => {
    await openSignedIn(page, '/drive');
    const own = await session(page);
    const owner = await page.evaluate(() => (JSON.parse(localStorage.getItem('drift-auth') ?? '{}') as { record?: { id?: string } }).record?.id ?? '');
    const created = await page.request.post('/api/collections/workspaces/records', { headers: { Authorization: own.token }, data: { name: `${PREFIX} workspace`, owner } });
    expect(created.ok(), await created.text()).toBe(true);
    const workspace = ((await created.json()) as { id: string }).id;
    await page.evaluate((id) => {
      const stored = JSON.parse(localStorage.getItem('drift-workspace') ?? '{}') as { state?: Record<string, unknown> };
      localStorage.setItem('drift-workspace', JSON.stringify({ ...stored, state: { ...stored.state, currentWorkspaceId: id } }));
    }, workspace);
    await page.goto('/drive');
    await expect(page.getByRole('navigation', { name: 'Views' }).first()).toBeVisible({ timeout: TIMEOUTS.login });
    const { token } = own;
    const headers = { Authorization: token };
    const made = await page.request.post('/api/collections/items/records', { headers, data: { workspace, parent: '', name: `${PREFIX} Ledger.dpage`, type: 'page', tags: [`${PREFIX.toLowerCase()}tax`] } });
    expect(made.ok(), await made.text()).toBe(true);
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Views' }).first()).toBeVisible({ timeout: TIMEOUTS.login });

    // ⌘K, type a tag and a word, then ⌘S: the builder opens with the rules.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill(`#${PREFIX.toLowerCase()}tax ledger`);
    await expect(palette.getByRole('button', { name: /Save as smart folder/ })).toBeVisible();
    await palette.getByRole('combobox').press('Control+s');
    const editor = page.getByTestId('smart-editor');
    await expect(editor).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(editor.getByRole('group', { name: /Rule: Tag has any of/ })).toBeVisible();
    await expect(editor.getByRole('group', { name: 'Rule: Text contains' })).toBeVisible();
    await editor.getByRole('button', { name: 'Save smart folder' }).click();
    await synced(page);

    // The pane's Smart folders row opens the overview, which lists it as a card with a count.
    await page.locator('a[href="/drive/smart"]').first().click();
    await expect(page).toHaveURL(/\/drive\/smart$/);
    const row = page.getByTestId('smart-overview-card').filter({ hasText: new RegExp(`${PREFIX.toLowerCase()}tax`, 'i') });
    await expect(row).toBeVisible({ timeout: TIMEOUTS.login });
    await expect(row.getByTestId('smart-overview-count')).toContainText('1', { timeout: TIMEOUTS.login });

    // The Drive row in "Smart folders" shows the chip and "Live".
    await page.goto('/drive');
    await page.getByRole('row', { name: /Select Smart folders/ }).dblclick();
    const home = page.getByRole('row', { name: new RegExp(`${PREFIX.toLowerCase()}tax`, 'i') });
    await expect(home.getByTestId('smart-matches')).toHaveText('1 match', { timeout: TIMEOUTS.login });
    await expect(home).toContainText('Live');
  });

});

test('/smart in a page embeds a live block; the overview count of the same folder matches', async ({ page }) => {
  await openSignedIn(page, '/drive');
  await createPage(page, `${PREFIX} embedded one.dpage`);
  await createPage(page, `${PREFIX} embedded two.dpage`);
  const doc = {
    ...EMPTY,
    show: ['page'],
    root: { op: 'all', rules: [{ field: 'text', op: 'contains', value: `${PREFIX} embedded` }] },
    placement: { sidebar: true, rail: false, home: false, today: false, badge: 'attention' },
  };
  const smartId = await createSmart(page, `${PREFIX} embedded ones.dsmart`, doc);
  const pageId = await createPageItem(page, { type: 'page', name: `${PREFIX} host.dpage` });
  await page.goto(`/i/${pageId}`);
  await expect(page.getByTestId('page-editor-surface')).toBeVisible({ timeout: TIMEOUTS.navigation });

  await page.getByTestId('page-editor-trailing-space').click();
  await expectCaretInBlock(page);
  await page.keyboard.type('/smart');
  await page.getByText('Smart folder', { exact: true }).first().click({ force: true });
  await page.getByRole('combobox', { name: 'Search items' }).fill(`${PREFIX} embedded ones`);
  await page.getByRole('option', { name: /embedded ones/ }).click();

  const embed = page.getByTestId('smart-embed');
  await expect(embed).toBeVisible({ timeout: TIMEOUTS.login });
  await expect(embed.getByTestId('smart-embed-row')).toHaveCount(2, { timeout: TIMEOUTS.login });
  await expect(embed).toContainText('live · 2');

  // The overview's count of the same folder follows.
  await page.goto('/drive/smart');
  const row = page.getByTestId('smart-overview-card').filter({ hasText: /embedded ones/ });
  await expect(row.getByTestId('smart-overview-count')).toContainText('2', { timeout: TIMEOUTS.login });
  expect(smartId).not.toBe('');
});
