/**
 * @file page-versions.spec.ts
 * @description End-to-end tests of page history against the real backend (the server runs with DRIFT_DOC_SNAPSHOT_IDLE=2s so the idle snapshot comes in seconds): edit, wait for snapshots, preview an old version, compare it with the current page, restore it, undo; leaving a page snapshots it; a second person sees the restore banner; an axe scan of the compact Versions card and the full list.
 *
 * Each test names its items with a token of its own and removes them afterwards.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { TEST_USER, TIMEOUTS, login } from './test-config';
import { startOwnServer } from './own-server';
import { cleanUp, docOf, expectCaretInBlock, firstBlockText, openPage, session, uniqueToken } from './page-helpers';

test.describe.configure({ mode: 'serial' });

let token = '';
test.beforeEach(() => {
  token = uniqueToken();
});
test.afterEach(async ({ page }) => {
  // The second-person test works on a server of its own and never opens this page.
  if (page.url() === 'about:blank') return;
  await cleanUp(page, token);
});

// The first block's text, in either page editor (page-helpers firstBlockText).
const editorOf = firstBlockText;

/** The versions the server lists for the page (the virtual current row included). */
async function versionsOf(page: Page, id: string): Promise<Array<{ id: string; kind: string; label: string }>> {
  const { token: auth } = await session(page);
  const response = await page.request.get(`/api/items/${id}/versions`, {
    headers: { Authorization: auth },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (
    (await response.json()) as {
      versions: Array<{ id: string; kind: string; label: string }>;
    }
  ).versions;
}

async function openVersionsTab(page: Page): Promise<void> {
  const show = page.getByRole('button', { name: 'Show side panel' });
  if (await show.count()) await show.first().click();
  // Versions are a section of the one-scroll info pane; "All versions" drills into the full list.
  await page.getByRole('button', { name: /^All versions/ }).click();
  await expect(page.getByTestId('info-versions').getByRole('list').first()).toBeVisible();
}

async function typeIn(page: Page, text: string): Promise<void> {
  await editorOf(page).click();
  await expectCaretInBlock(page);
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}

test('the compact Versions card and the full version list pass an axe scan', async ({ page }) => {
  const id = await openPage(page, `History axe ${token}`);
  await typeIn(page, 'Something to snapshot');
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('Something to snapshot');
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);

  const show = page.getByRole('button', { name: 'Show side panel' });
  if (await show.count()) await show.first().click();
  const card = page.getByTestId('prop-versions');
  await expect(card).toBeVisible();
  let results = await new AxeBuilder({ page }).include('[data-testid="prop-versions"]').analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

  await page.getByRole('button', { name: /^All versions/ }).click();
  await expect(page.getByTestId('info-versions').getByRole('list').first()).toBeVisible();
  results = await new AxeBuilder({ page }).include('[data-testid="info-versions"]').analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

  // The back chevron returns to the Info panel with its compact card.
  await page.getByRole('button', { name: 'Back to Info' }).click();
  await expect(card).toBeVisible();
});

test('idle snapshots, preview, compare, restore and undo', async ({ page }) => {
  const id = await openPage(page, `History ${token}`);
  await typeIn(page, 'First paragraph');
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('First paragraph');
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);

  await page.keyboard.press('Enter');
  await page.keyboard.type('Second added paragraph');
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('Second added paragraph');
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);

  await openVersionsTab(page);
  const rows = page.getByTestId('page-version-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Current');

  // Preview the oldest: only the first paragraph, with the way back.
  await page
    .getByRole('button', { name: /^Preview the version from/ })
    .last()
    .click();
  const overlay = page.getByTestId('snapshot-overlay');
  await expect(overlay).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(overlay.getByTestId('snapshot-view')).toContainText('First paragraph');
  await expect(overlay.getByTestId('snapshot-view')).not.toContainText('Second added paragraph');
  await expect(overlay.getByRole('button', { name: 'Restore' })).toBeVisible();
  await overlay.getByRole('button', { name: 'Back to current' }).click();
  await expect(page.getByTestId('page-editor-surface')).toContainText('Second added paragraph');

  // The newest snapshot, on the scrubber: a coral region from the stop before, and the first block it changed.
  await page
    .getByRole('button', { name: /^Preview the version from/ })
    .first()
    .click();
  await expect(overlay).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(overlay.getByTestId('scrubber-changed')).toBeAttached({ timeout: TIMEOUTS.navigation });
  await expect(overlay.getByTestId('scrubber-change-line')).toContainText('Changed in v', { timeout: TIMEOUTS.navigation });
  await overlay.getByRole('button', { name: 'Back to current' }).click();
  await expect(page.getByTestId('page-editor-surface')).toContainText('Second added paragraph');

  // Compare: the added paragraph is in the current side.
  await page
    .getByRole('button', { name: /^Compare the version from/ })
    .last()
    .click();
  const compare = page.getByTestId('page-compare');
  await expect(compare.getByTestId('page-compare-summary')).toContainText('added since', { timeout: TIMEOUTS.navigation });
  await expect(compare).toContainText('Second added paragraph');
  await expect(compare.getByRole('button', { name: 'Copy text' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).first().click();
  await expect(compare).toHaveCount(0);

  // Restore the oldest version: immediate, no question; the page text is back.
  await page
    .getByRole('button', { name: /^Restore the version from/ })
    .last()
    .click();
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).not.toContain('Second added paragraph');
  expect(await docOf(page, id)).toContain('First paragraph');
  await expect(page.getByTestId('page-editor-surface')).not.toContainText('Second added paragraph', { timeout: 15_000 });

  // Undo brings the later text back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('Second added paragraph');
});

test('leaving a page snapshots its history', async ({ page }) => {
  const id = await openPage(page, `Leave ${token}`);
  await typeIn(page, 'Written just before leaving');
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('Written just before leaving');
  await page.goto('/drive');
  await expect(page.getByRole('main')).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
});

test('a named version is kept and listed with its name', async ({ page }) => {
  const id = await openPage(page, `Named ${token}`);
  await typeIn(page, 'Something worth keeping');
  await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('Something worth keeping');
  await openVersionsTab(page);
  await page.getByRole('button', { name: 'Save version' }).click();
  await page.getByLabel('Version name').fill('Milestone one');
  // The same button saves once the name field is open next to it.
  await page.getByRole('button', { name: 'Save version' }).click();
  // The current row says "Same as “Milestone one”" too, so the kept row is picked by its kind.
  await expect(page.locator('[data-testid="page-version-row"][data-version-kind="named"]').filter({ hasText: 'Milestone one' })).toBeVisible({ timeout: TIMEOUTS.navigation });
  expect((await versionsOf(page, id)).some((v) => v.label === 'Milestone one')).toBe(true);
});

test('a second person with the page open sees who restored a version', async ({ browser }) => {
  test.setTimeout(120_000); // a server of its own, two sign-ins, three snapshots
  // The shared e2e backends refuse sign-ups, as a real server does: the second person needs a server of the test's own.
  const server = await startOwnServer({ DRIFT_DOC_SNAPSHOT_IDLE: '2s' });
  const ownerContext = await browser.newContext({ baseURL: server.url, viewport: { width: 1280, height: 900 } });
  const page = await ownerContext.newPage();
  try {
    await login(page, TEST_USER);
    const id = await openPage(page, `Banner ${token}`);
    const { token: auth, workspace } = await session(page);
    const headers = { Authorization: auth };

    // A second member of the workspace.
    const email = `second-${token}@drift.test`;
    const password = 'drift-e2e-second-1';
    const created = await page.request.post('/api/collections/users/records', {
      data: { email, password, passwordConfirm: password, name: 'Jo Second' },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const user = (await created.json()) as { id: string };
    const member = await page.request.post('/api/collections/workspace_members/records', { headers, data: { workspace, user: user.id, role: 'member' } });
    expect(member.ok(), await member.text()).toBe(true);

    await typeIn(page, 'Original text');
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('Original text');
    await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    const old = (await versionsOf(page, id)).find((v) => v.id !== 'current');
    expect(old).toBeDefined();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Later text');
    await expect.poll(() => docOf(page, id), { timeout: 15_000 }).toContain('Later text');

    const context = await browser.newContext({ baseURL: server.url, viewport: { width: 1280, height: 900 }, storageState: { cookies: [], origins: [] } });
    try {
      const other = await context.newPage();
      await test.step('second person signs in', async () => {
        await other.addInitScript(
          (space) =>
            localStorage.setItem(
              'drift-workspace',
              JSON.stringify({
                state: { currentWorkspaceId: space },
                version: 0,
              }),
            ),
          workspace,
        );
        await other.goto('/');
        await other.getByLabel(/email address/i).fill(email, { timeout: 10_000 }).catch(async (error) => {
          await other.screenshot({ path: test.info().outputPath('second-login.png') });
          throw error;
        });
        await other.getByLabel(/^password$/i).fill(password);
        await other.getByRole('button', { name: /^sign in$/i }).click();
        await expect(other.getByRole('navigation', { name: 'Views' }).first()).toBeVisible({ timeout: TIMEOUTS.login });
      });
      await test.step('second person opens the page', async () => {
        await other.goto(`/i/${id}`);
        await expect(other.getByTestId('page-editor-surface')).toContainText('Later text', { timeout: 20_000 });
      });
      await test.step('first person restores', async () => {
        const restore = await page.request.post(`/api/items/${id}/versions/${old?.id}/restore`, { headers });
        expect(restore.ok(), await restore.text()).toBe(true);
      });
      await test.step('banner appears', async () => {
        await expect(other.getByText(/^Restored to .* by /)).toBeVisible({
          timeout: 20_000,
        });
        await expect(other.getByTestId('page-editor-surface')).not.toContainText('Later text', { timeout: 20_000 });
      });
    } finally {
      await context
        .pages()[0]
        ?.screenshot({ path: test.info().outputPath('second-person.png') })
        .catch(() => undefined);
      await context.close();
    }
  } finally {
    await ownerContext.close().catch(() => undefined);
    await server.stop();
  }
});
