/**
 * @file whiteboard-visual.spec.ts
 * @description Visual snapshots of the whiteboard interface: the dock, style bar and pills with a selection, the Export and more menu, the gallery, the embed, and the phone dock with its style sheet (light and dark). Runs as the `visual` project after the other tests.
 */
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, openPage, session, uniqueToken } from './page-helpers';
import { TIMEOUTS } from './test-config';
import { boardDocOf, canvasOf, openBoard, rectangleElement } from './whiteboard-helpers';

test.describe.configure({ mode: 'serial' });

let token = '';
let made: string[] = [];
test.beforeEach(() => {
  token = uniqueToken();
  made = [];
});
test.afterEach(async ({ page }) => {
  // Read the session while the app is still open, then leave the board so its pending saves cannot bring it back.
  const { token: auth } = await session(page).catch(() => ({ token: '' }));
  await page.goto('/drive').catch(() => undefined);
  for (const id of made) {
    await page.request.delete(`/api/items/${id}`, { headers: { Authorization: auth } }).catch(() => undefined);
    await page.request.delete(`/api/trash/${id}`, { headers: { Authorization: auth } }).catch(() => undefined);
  }
  await cleanUp(page, token);
});

const twoRectangles = () => boardDocOf(rectangleElement('rectA0000000001', -320, -120, '#e03131', 'a0'), rectangleElement('rectB0000000002', 80, 40, '#1e1e1e', 'a1'));
const styleBar = (page: Page) => page.getByRole('toolbar', { name: 'Shape style' });

async function selectAll(page: Page): Promise<void> {
  await canvasOf(page).click({ position: { x: 8, y: 300 } });
  await page.keyboard.press('ControlOrMeta+a');
}

const SHOT = { maxDiffPixels: 200, animations: 'disabled' } as const;

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Whiteboard toolbar in ${theme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: value, sidebar: { recentItemsCount: 5 } }, version: 1 }));
      }, theme);
    });

    test('the gallery', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      made.push(await openBoard(page, `Visual gallery ${token}`, twoRectangles()));
      await page.goto('/whiteboards');
      await expect(page.getByTestId('template-kanban')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (theme === 'light') await expect(page.getByRole('main')).toHaveScreenshot(`whiteboard-gallery-${theme}.png`, { ...SHOT, mask: [page.getByLabel('Status'), page.getByTestId('item-time'), page.getByTestId('board-card')] });
    });

    test('the embed in a page, viewing and editing', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openPage(page, `Visual embed ${token}`);
      await page.getByTestId('page-editor-trailing-space').click();
      await page.waitForTimeout(500);
      await page.keyboard.type('/');
      await page.getByText('New whiteboard here').click({ force: true });
      const embed = page.getByTestId('whiteboard-embed');
      await expect(embed).toBeVisible({ timeout: TIMEOUTS.navigation });
      await expect(embed.locator('.excalidraw canvas.interactive')).toBeVisible({ timeout: TIMEOUTS.navigation });
      await page.evaluate(() => document.fonts.ready);
      const section = page.getByTestId('item-embed');
      if (theme === 'light') await expect(section).toHaveScreenshot(`whiteboard-embed-view-${theme}.png`, { ...SHOT, mask: [section.locator("> div").first()] });
      await embed.getByTestId('whiteboard-embed-edit').click();
      await expect(embed.getByRole('toolbar', { name: 'Tools' })).toBeVisible();
    });

    test('the dock, the style bar and the pills with a selection', { tag: '@visual' }, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      made.push(await openBoard(page, `Visual bar ${token}`, twoRectangles()));
      await selectAll(page);
      await expect(styleBar(page)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // The stage only: the side pane lists the board by its random name.
      await expect(page.locator('[data-whiteboard-root]')).toHaveScreenshot(`whiteboard-interface-${theme}.png`, { ...SHOT, mask: [page.getByLabel('Status')] });
    });

    test('the Export and more menu open', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      made.push(await openBoard(page, `Visual menu ${token}`, twoRectangles()));
      await page.getByRole('button', { name: 'Export and more' }).click();
      await expect(page.getByRole('menuitem', { name: 'Find in board' })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (theme === 'light') await expect(page.locator('[data-whiteboard-root]')).toHaveScreenshot(`whiteboard-menu-${theme}.png`, { ...SHOT, mask: [page.getByLabel('Status')] });
    });

    test('the phone dock with the style sheet', { tag: theme === 'light' ? '@visual' : [] }, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      made.push(await openBoard(page, `Visual phone ${token}`, twoRectangles()));
      await selectAll(page);
      // Selecting opens the style sheet by itself.
      await expect(page.getByRole('dialog').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (theme === 'light') await expect(page).toHaveScreenshot(`whiteboard-phone-${theme}.png`, { ...SHOT, mask: [page.getByLabel('Status')] });
    });
  });
}
