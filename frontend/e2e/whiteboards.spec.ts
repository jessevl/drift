/**
 * @file whiteboards.spec.ts
 * @description End-to-end tests of whiteboards against the real backend: make a board from a template, draw, reload; paste an image (stored as an asset); two clients draw on one board and edit the same element; thumbnails reach the landing cards; embed a board in a page and edit it there.
 *
 * Each test names its boards with a token of its own, or records their ids, and removes them afterwards.
 */
import { expect, test, type Page } from '@playwright/test';
import { TIMEOUTS, openSignedIn } from './test-config';
import { cleanUp, docOf, openPage, recordOf, session, uniqueToken } from './page-helpers';
import { boardOf, canvasOf, drawRectangle, liveOfType, oneRectangle, openBoard, secondClient, waitForCanvas } from './whiteboard-helpers';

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

test('a board made from a template keeps what is drawn on it across a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  await openSignedIn(page, '/whiteboards');
  await page.getByTestId('template-kanban').click();
  await expect(page).toHaveURL(/\/i\//, { timeout: TIMEOUTS.navigation });
  await waitForCanvas(page);
  const id = new URL(page.url()).pathname.split('/').pop() ?? '';
  made.push(id);

  // The template's shapes are on the board.
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBeGreaterThan(5);
  const before = liveOfType(await boardOf(page, id), 'rectangle').length;

  await drawRectangle(page, { x: 400, y: 500 }, { x: 520, y: 580 });
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(before + 1);

  await page.reload();
  await waitForCanvas(page);
  // Selecting everything shows the style bar only when something is on the board.
  await canvasOf(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.getByRole('toolbar', { name: 'Shape style' })).toBeVisible();
  expect(liveOfType(await boardOf(page, id), 'rectangle').length).toBe(before + 1);
});

const TEMPLATE_IDS = ['mood-board', 'flowchart', 'kanban', 'mind-map', 'retrospective'] as const;

test('the landing lists every template in one row, each card with its clay object', async ({ page }) => {
  await openSignedIn(page, '/whiteboards');
  const row = page.getByRole('list', { name: 'Templates' });
  await expect(row.getByRole('button')).toHaveCount(TEMPLATE_IDS.length + 1, { timeout: TIMEOUTS.navigation });
  for (const id of ['blank', ...TEMPLATE_IDS]) await expect(page.getByTestId(`template-${id}`).locator('[data-clay]')).toHaveCount(1);
});

for (const template of ['blank', ...TEMPLATE_IDS]) {
  test(`a board made from the ${template} template opens and holds its shapes`, async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 900 });
    await openSignedIn(page, '/whiteboards');
    await page.getByTestId(`template-${template}`).click();
    await expect(page).toHaveURL(/\/i\//, { timeout: TIMEOUTS.navigation });
    await waitForCanvas(page);
    const id = new URL(page.url()).pathname.split('/').pop() ?? '';
    made.push(id);
    if (template === 'blank') return;
    await expect.poll(async () => Object.keys((await boardOf(page, id)).elements).length, { timeout: 15_000 }).toBeGreaterThan(3);
  });
}

test('two boards from one template get different element ids', async ({ page }) => {
  const idsOf = async (): Promise<string[]> => {
    await openSignedIn(page, '/whiteboards');
    await page.getByTestId('template-flowchart').click();
    await expect(page).toHaveURL(/\/i\//, { timeout: TIMEOUTS.navigation });
    await waitForCanvas(page);
    const id = new URL(page.url()).pathname.split('/').pop() ?? '';
    made.push(id);
    await expect.poll(async () => Object.keys((await boardOf(page, id)).elements).length, { timeout: 15_000 }).toBeGreaterThan(3);
    return Object.keys((await boardOf(page, id)).elements);
  };
  const first = await idsOf();
  const second = await idsOf();
  expect(first.filter((id) => second.includes(id))).toEqual([]);
});

test('a pasted image is stored as an asset and the board file holds its reference', async ({ page }) => {
  const id = await openBoard(page, `Paste board ${token}`);
  await canvasOf(page).click({ position: { x: 300, y: 300 } });
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 32;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = '#6D4FD0';
      context.fillRect(0, 0, 48, 32);
    }
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b ?? new Blob()), 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'pasted.png', { type: 'image/png' }));
    (document.activeElement ?? document).dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  });

  await expect.poll(async () => Object.values((await boardOf(page, id)).files ?? {}).map((f) => f.asset), { timeout: 15_000 }).toEqual([expect.stringMatching(/^asset:[0-9a-f]{64}$/)]);
  const board = await boardOf(page, id);
  expect(liveOfType(board, 'image').length).toBe(1);
  expect(JSON.stringify(board)).not.toContain('data:image');

  // The bytes were uploaded: the server hands out a download token for the hash.
  const sha = Object.values(board.files)[0]?.asset?.slice('asset:'.length) ?? '';
  const { token: auth } = await session(page);
  await expect
    .poll(async () => {
      const response = await page.request.post('/api/blobs/tokens', { headers: { Authorization: auth }, data: { hashes: [sha] } });
      return Object.keys(((await response.json()) as { tokens: Record<string, string> }).tokens);
    }, { timeout: 15_000 })
    .toEqual([sha]);

  // After a reload the image is drawn again from its asset.
  await page.reload();
  await waitForCanvas(page);
  await expect.poll(async () => (await boardOf(page, id)).files[Object.keys(board.files)[0] ?? '']?.asset).toBe(`asset:${sha}`);
});

test('two clients draw on one board at the same time and both drawings survive', async ({ page, browser, baseURL }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  const id = await openBoard(page, `Two clients ${token}`);
  const other = await secondClient(browser, baseURL);
  try {
    await other.setViewportSize({ width: 1900, height: 900 });
    await openSignedIn(other, `/i/${id}`);
    await waitForCanvas(other);

    await drawRectangle(page, { x: 200, y: 200 }, { x: 320, y: 280 });
    await drawRectangle(other, { x: 700, y: 400 }, { x: 820, y: 480 });

    await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 20_000 }).toBe(2);
    // Each client now shows both: reloading either one reads the merged board.
    await other.reload();
    await waitForCanvas(other);
    await canvasOf(other).click({ position: { x: 5, y: 5 } });
    await other.keyboard.press('ControlOrMeta+a');
    await expect(other.getByRole('toolbar', { name: 'Shape style' })).toBeVisible();
    expect(liveOfType(await boardOf(other, id), 'rectangle').length).toBe(2);
  } finally {
    await other.context().close();
  }
});

test('a remote change appears on the other board without a reload', async ({ page, browser, baseURL }) => {
  const id = await openBoard(page, `Live board ${token}`);
  const other = await secondClient(browser, baseURL);
  try {
    await openSignedIn(other, `/i/${id}`);
    await waitForCanvas(other);
    const before = await other.locator('.excalidraw canvas.static').first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await drawRectangle(page, { x: 300, y: 300 }, { x: 460, y: 400 });
    await expect
      .poll(async () => other.locator('.excalidraw canvas.static').first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()), { timeout: 20_000 })
      .not.toBe(before);
  } finally {
    await other.context().close();
  }
});

test('a collaborator appears within a second: a face in the bar and a named cursor on the canvas, gone when they leave', async ({ page, browser, baseURL }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  const id = await openBoard(page, `Presence ${token}`);
  const other = await secondClient(browser, baseURL);
  try {
    const started = Date.now();
    await openSignedIn(other, `/i/${id}`);
    await waitForCanvas(other);
    // Opening the board announces the person; the person already there answers at once.
    await expect(other.getByTestId('open-item-people')).toBeVisible({ timeout: 3000 });
    const box = await canvasOf(page).boundingBox();
    if (!box) throw new Error('No canvas box');
    // Keep the pointer moving a little: positions are sent at most five times a second.
    for (let step = 0; step < 6; step++) {
      await page.mouse.move(box.x + 300 + step * 12, box.y + 300 + step * 6);
      await page.waitForTimeout(80);
    }
    expect(Date.now() - started).toBeLessThan(8000);
    // Their cursor shows with their name, in the other person's view.
    await expect(other.getByTestId('remote-cursor')).toBeVisible({ timeout: 3000 });
    await expect(other.getByTestId('remote-cursor')).toContainText(/\S/);
    // Closing the board tells the others: the face goes at once, not after a timeout.
    await page.goto('/drive');
    await expect(other.getByTestId('open-item-people')).toHaveCount(0, { timeout: 5000 });
  } finally {
    await other.context().close();
  }
});

/** The versions the server lists for a board (the virtual current row first). */
async function versionsOf(page: Page, id: string): Promise<Array<{ id: string; blocks: number; kind: string }>> {
  const { token: auth } = await session(page);
  const response = await page.request.get(`/api/items/${id}/versions`, { headers: { Authorization: auth } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { versions: Array<{ id: string; blocks: number; kind: string }> }).versions;
}

test('a board has history: preview shows the drawing, the scrubber moves, restore brings the old drawing back and Undo returns', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  const id = await openBoard(page, `History ${token}`, oneRectangle('histRect0000001'));
  made.push(id);
  await drawRectangle(page, { x: 200, y: 200 }, { x: 320, y: 280 });
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(2);
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await drawRectangle(page, { x: 500, y: 300 }, { x: 640, y: 380 });
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(3);
  await expect.poll(async () => (await versionsOf(page, id)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);

  const listed = await versionsOf(page, id);
  expect(listed[0]?.blocks).toBe(3);
  expect(listed.some((v) => v.blocks === 2)).toBe(true);

  const show = page.getByRole('button', { name: 'Show side panel' });
  if (await show.count()) await show.first().click();
  await page.getByRole('button', { name: /^All versions/ }).click();
  const rows = page.getByTestId('page-version-row');
  await expect(rows.first()).toContainText('Current');
  await expect(rows.first()).toContainText('3 elements');
  await expect(page.getByRole('button', { name: /^Compare the version from/ })).toHaveCount(0);

  // Preview the oldest snapshot: a drawing, not text, with the way back and the scrubber.
  await page.getByRole('button', { name: /^Preview the version from/ }).last().click();
  const overlay = page.getByTestId('snapshot-overlay');
  await expect(overlay).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(overlay.getByTestId('board-snapshot').locator('.excalidraw canvas.interactive')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(overlay.getByLabel(/^Version \d+ of \d+$/)).toBeVisible();
  const slider = overlay.getByRole('slider');
  const before = await overlay.getByTestId('board-snapshot').getAttribute('data-version');
  await slider.focus();
  await page.keyboard.press('End');
  await expect.poll(() => overlay.getByTestId('board-snapshot').getAttribute('data-version')).not.toBe(before);
  await page.keyboard.press('Home');
  await expect.poll(() => overlay.getByTestId('board-snapshot').getAttribute('data-version')).toBe(before);
  await overlay.getByRole('button', { name: 'Back to current' }).click();
  await expect(page.getByTestId('snapshot-overlay')).toHaveCount(0);
  await waitForCanvas(page);

  // Restore the oldest: it acts at once and offers Undo (no question first), and the stored board has the old drawing.
  const staticPixels = () => page.locator('.excalidraw canvas.static').first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const drawnBefore = await staticPixels();
  await page.getByRole('button', { name: /^Restore the version from/ }).last().click();
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(1);
  // The open canvas follows the restore without a reload: what it draws changed.
  await expect.poll(staticPixels, { timeout: 15_000 }).not.toBe(drawnBefore);

  // Undo (the toast's button, not the toolbar's) brings the later drawing back, and it survives a reload.
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(3);
  await page.reload();
  await waitForCanvas(page);
  expect(liveOfType(await boardOf(page, id), 'rectangle')).toHaveLength(3);
});

test('a concurrent edit to the same element resolves by version: the element edited more often wins', async ({ page, browser, baseURL }) => {
  const elementId = 'sharedRect000001';
  await page.setViewportSize({ width: 1900, height: 900 });
  const id = await openBoard(page, `Same element ${token}`, oneRectangle(elementId));
  const other = await secondClient(browser, baseURL);
  try {
    await openSignedIn(other, `/i/${id}`);
    await waitForCanvas(other);
    await other.context().setOffline(true);

    const recolor = async (client: Page, color: string) => {
      const box = await canvasOf(client).boundingBox();
      if (!box) throw new Error('No canvas box');
      // The board opens centered on its one rectangle: click its border to select it.
      await client.mouse.click(box.x + box.width / 2 - 120, box.y + box.height / 2);
      await client.getByRole('button', { name: 'More colors' }).click();
      await client.getByRole('button', { name: `Stroke: ${color}` }).click();
      await client.keyboard.press('Escape');
    };
    await recolor(page, 'Red');
    await recolor(page, 'Blue'); // two edits: version 3
    await recolor(other, 'Green'); // one edit while offline: version 2
    await expect.poll(async () => (await boardOf(page, id)).elements[elementId]?.strokeColor, { timeout: 15_000 }).toBe('#3f7fd1');

    await other.context().setOffline(false);
    await other.evaluate(() => window.dispatchEvent(new Event('online')));
    // The merge rule: the higher version wins, on both clients and on the server.
    await other.waitForTimeout(3000);
    await other.reload();
    await waitForCanvas(other);
    expect((await boardOf(page, id)).elements[elementId]?.strokeColor).toBe('#3f7fd1');
    expect((await boardOf(page, id)).elements[elementId]?.version).toBeGreaterThanOrEqual(3);
  } finally {
    await other.context().close();
  }
});

test('thumbnails follow edits and appear on the landing cards', async ({ page }) => {
  const id = await openBoard(page, `Thumb board ${token}`);
  expect((await recordOf(page, id, 'thumbs')).thumbs ?? null).toBeNull();
  await drawRectangle(page, { x: 300, y: 300 }, { x: 500, y: 420 });
  // The thumbnail is rendered after 5 seconds without edits.
  await expect.poll(async () => ((await recordOf(page, id, 'thumbs')).thumbs as { m?: string } | null)?.m ?? '', { timeout: 30_000 }).toMatch(/^[0-9a-f]{64}$/);

  await page.goto('/whiteboards');
  const card = page.getByTestId('board-card').filter({ hasText: `Thumb board ${token}` });
  await expect(card).toBeVisible({ timeout: TIMEOUTS.navigation });
  const image = card.getByTestId('board-thumbnail');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 10_000 }).toBe(true);

  const first = ((await recordOf(page, id, 'thumbs')).thumbs as { m: string }).m;
  await page.goto(`/i/${id}`);
  await waitForCanvas(page);
  await drawRectangle(page, { x: 600, y: 500 }, { x: 760, y: 600 });
  await expect.poll(async () => ((await recordOf(page, id, 'thumbs')).thumbs as { m: string }).m, { timeout: 30_000 }).not.toBe(first);
});

test('a board embedded in a page is edited in place and the board file shows the change', async ({ page }) => {
  const pageName = `Embed host ${token}`;
  await openPage(page, pageName);
  await page.getByTestId('page-editor-trailing-space').click();
  await page.waitForTimeout(500);
  await page.keyboard.type('/');
  await page.getByText('New whiteboard here').click({ force: true });

  const embed = page.getByTestId('whiteboard-embed');
  await expect(embed).toBeVisible({ timeout: TIMEOUTS.navigation });
  await expect(page.getByRole('region', { name: new RegExp(`Embedded ${pageName} whiteboard`) })).toBeVisible();
  const { token: auth } = await session(page);
  const found = await page.request.get('/api/collections/items/records', { headers: { Authorization: auth }, params: { filter: `name ~ '${token}' && type = 'whiteboard' && deleted = ''`, fields: 'id,name' } });
  const boards = ((await found.json()) as { items: Array<{ id: string; name: string }> }).items;
  expect(boards).toHaveLength(1);
  const boardId = boards[0]?.id ?? '';
  expect(boards[0]?.name).toBe(`${pageName} whiteboard.dboard`);

  // View only until it is clicked.
  await expect(embed).toHaveAttribute('data-editing', 'false');
  await embed.getByTestId('whiteboard-embed-edit').click();
  await expect(embed).toHaveAttribute('data-editing', 'true');

  await embed.getByRole('button', { name: 'Shapes' }).click();
  await page.getByRole('menuitemradio', { name: 'Rectangle' }).click();
  const box = await embed.locator('.excalidraw canvas.interactive').boundingBox();
  if (!box) throw new Error('The embed has no canvas');
  await page.mouse.move(box.x + 120, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 300, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => liveOfType(await boardOf(page, boardId), 'rectangle').length, { timeout: 15_000 }).toBe(1);

  // Esc leaves edit mode and the keyboard goes back to the page's side of the embed.
  await page.keyboard.press('Escape');
  await expect(embed).toHaveAttribute('data-editing', 'false');
  await expect(embed.getByTestId('whiteboard-embed-edit')).toBeFocused();

  // A double-click on the board edits again; a press outside returns it to viewing.
  await embed.getByTestId('whiteboard-embed-frame').dblclick({ position: { x: 40, y: 250 } });
  await expect(embed).toHaveAttribute('data-editing', 'true');
  await page.getByTestId('page-title-row').click();
  await expect(embed).toHaveAttribute('data-editing', 'false');
  // The page document still holds only the reference.
  expect(await docOf(page, new URL(page.url()).pathname.split('/').pop() ?? '')).toContain(boardId);
});

test('a page whose embed is shown as a preview loads no Excalidraw code', async ({ page }) => {
  const pageName = `Preview host ${token}`;
  const pageId = await openPage(page, pageName);
  await page.getByTestId('page-editor-trailing-space').click();
  await page.waitForTimeout(500);
  await page.keyboard.type('/');
  await page.getByText('New whiteboard here').click({ force: true });
  await expect(page.getByTestId('whiteboard-embed')).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.getByRole('button', { name: 'Show as a preview' }).click();
  await expect(page.getByTestId('whiteboard-embed')).toHaveCount(0);
  await expect(page.getByTestId('whiteboard-preview').or(page.getByText('The preview appears after'))).toBeVisible();
  // Wait for the page to be saved with the display change, then load it again and watch the network.
  await expect.poll(async () => await docOf(page, pageId), { timeout: 15_000 }).toContain('preview');
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await page.goto(`/i/${pageId}`);
  await expect(page.getByRole('region', { name: new RegExp(`Embedded ${pageName} whiteboard`) })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await page.waitForTimeout(1500);
  expect(requested.filter((url) => /WhiteboardCanvas|WhiteboardEmbed|@excalidraw|excalidraw_excalidraw/i.test(url))).toEqual([]);
});

test('keyboard: Tab moves through an embedded board without trapping, Esc leaves edit mode', async ({ page }) => {
  await openPage(page, `Tab host ${token}`);
  await page.getByTestId('page-editor-trailing-space').click();
  await page.waitForTimeout(500);
  await page.keyboard.type('/');
  await page.getByText('New whiteboard here').click({ force: true });
  const embed = page.getByTestId('whiteboard-embed');
  await expect(embed).toBeVisible({ timeout: TIMEOUTS.navigation });
  const edit = embed.getByTestId('whiteboard-embed-edit');
  await edit.focus();
  await page.keyboard.press('Enter');
  await expect(embed).toHaveAttribute('data-editing', 'true');
  await expect(embed.getByRole('toolbar', { name: 'Tools' })).toBeVisible({ timeout: TIMEOUTS.navigation });
  await edit.focus();
  await page.keyboard.press('Tab');
  // The first stop after the toggle is inside the board's own toolbar or canvas, and Shift+Tab comes back.
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-testid="whiteboard-embed"]') !== null)).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(edit).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(embed).toHaveAttribute('data-editing', 'false');
});
