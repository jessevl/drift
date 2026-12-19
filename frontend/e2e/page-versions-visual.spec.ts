/**
 * @file page-versions-visual.spec.ts
 * @description Visual snapshots of a page's history in light and dark mode at 1440x900: the Versions list (Show all) in the side panel's one scroll with a named version, and the compare view. Times are removed by e2e/dates-hidden.css (they change every day and their width moves the chips beside them).
 *
 * Runs as the `visual` project, after the other tests. It makes its own "E2E-V ..." page and removes it afterwards.
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { TIMEOUTS, openSignedIn } from './test-config';
import { cleanUp, createItem, session } from './page-helpers';

test.describe.configure({ mode: 'serial' });

const DATES_HIDDEN = fileURLToPath(new URL('./dates-hidden.css', import.meta.url));
const PREFIX = 'E2E-V ';

function block(order: number, text: string) {
  return { id: `b${order}`, type: 'Paragraph', meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: 'paragraph', children: [{ text }], props: { nodeType: 'block' } }] };
}

const doc = (...texts: string[]) => Object.fromEntries(texts.map((text, i) => [`b${i}`, block(i, text)]));

/** A page with two named versions and a later edit, which the server snapshots once the page is idle (DRIFT_DOC_SNAPSHOT_IDLE=2s in e2e). */
async function seed(page: Page): Promise<string> {
  await openSignedIn(page, '/drive');
  await expect(page.getByRole('main')).toBeVisible({ timeout: TIMEOUTS.navigation });
  const id = await createItem(page, { type: 'page', name: `${PREFIX}Budget.dpage`, doc: doc('Running total for the renovation.') });
  const { token } = await session(page);
  const headers = { Authorization: token };
  const name = async (label: string) => expect((await page.request.post(`/api/items/${id}/versions`, { headers, data: { label } })).ok()).toBe(true);
  await name('First draft');
  await page.request.patch(`/api/collections/items/records/${id}`, { headers, data: { doc: doc('Running total for the renovation.', 'Quotes live in the contractor sheet.') } });
  await name('Before review');
  await page.request.patch(`/api/collections/items/records/${id}`, { headers, data: { doc: doc('Running total for the renovation.', 'Quotes live in the contractor sheet.', 'Payments follow the schedule below.') } });
  // The idle snapshot of the last edit lands about two seconds later. Waiting for it gives the list the same rows every run
  // (Current, that snapshot, Before review, First draft); before it, the Current row reads "… since “Before review”".
  await expect
    .poll(async () => {
      const response = await page.request.get(`/api/items/${id}/versions`, { headers });
      const body = (await response.json()) as { versions?: { kind: string; current: boolean }[] };
      return body.versions?.find((version) => !version.current)?.kind;
    }, { timeout: TIMEOUTS.navigation })
    .toBe('auto');
  return id;
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Page history in ${theme} mode`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
        localStorage.setItem('drift-navigation', JSON.stringify({ state: { sidePanelOpen: true }, version: 1 }));
      }, theme);
    });

    test.afterEach(async ({ page }) => {
      await cleanUp(page, PREFIX);
    });

    test('the Versions list and the compare view match their snapshots', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      const id = await seed(page);
      await page.goto(`/i/${id}`);
      await expect(page.getByTestId('page-editor-surface')).toContainText('Payments follow', { timeout: TIMEOUTS.navigation });
      await page.getByRole('button', { name: /^All versions/ }).click();
      await expect(page.locator('[data-testid="page-version-row"][data-version-kind="named"]').filter({ hasText: 'Before review' })).toBeVisible({ timeout: TIMEOUTS.navigation });
      if (theme === 'light') await expect(page).toHaveScreenshot(`page-versions-tab-${theme}.png`, {
        // The rows' counts of characters and blocks follow the editor's autosave (an idle snapshot adds or merges entries), so the rows are masked: the list's layout is the picture.
        mask: [page.getByLabel('Status'), page.getByTestId('page-meta-time'), page.getByTestId('storage-meter'), page.getByTestId('page-version-row')],
        maxDiffPixels: 200,
        animations: 'disabled',
        stylePath: DATES_HIDDEN,
      });

      await page.getByRole('button', { name: /^Compare the version from/ }).last().click();
      await expect(page.getByTestId('page-compare-summary')).toContainText('added since', { timeout: TIMEOUTS.navigation });
      if (theme === 'light') await expect(page.getByRole('dialog')).toHaveScreenshot(`page-versions-compare-${theme}.png`, { mask: [page.getByTestId('page-compare').locator('p').first()], maxDiffPixels: 200, animations: 'disabled' });
    });
  });
}
