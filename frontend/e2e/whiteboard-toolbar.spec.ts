/**
 * @file whiteboard-toolbar.spec.ts
 * @description End-to-end tests of the whiteboard interface: every tool chosen from the dock (the group flyouts included) draws something that is stored, the dock is one tab stop moved with Up and Down, the style bar floats above a selection only, a sticky note is a tool, the minimap and zoom pill move the view, export and search live in the "Export and more" menu, the phone dock has 44 px targets, the axe scan passes, and no request leaves for a third-party host while a board is open.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cleanUp, session, uniqueToken } from './page-helpers';
import { boardDocOf, boardOf, canvasOf, liveOfType, openBoard, rectangleElement, waitForCanvas } from './whiteboard-helpers';

/** Two rectangles that differ in position and stroke color. */
const twoRectangles = () => boardDocOf(rectangleElement('rectA0000000001', -320, -120, '#e03131', 'a0'), rectangleElement('rectB0000000002', 80, 40, '#1e1e1e', 'a1'));

async function wide(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1900, height: 900 });
}

async function selectAll(page: Page): Promise<void> {
  await canvasOf(page).click({ position: { x: 8, y: 300 } });
  await page.keyboard.press('ControlOrMeta+a');
}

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

const dock = (page: Page) => page.getByRole('toolbar', { name: 'Tools' });
const styleBar = (page: Page) => page.getByRole('toolbar', { name: 'Shape style' });
const phoneBar = (page: Page) => page.getByRole('toolbar', { name: 'Whiteboard tools' });

/** Opens a group's flyout in the dock and picks one of its tools. */
async function pickTool(page: Page, group: string, tool: string): Promise<void> {
  await dock(page).getByRole('button', { name: group, exact: true }).click();
  await page.getByRole('menuitemradio', { name: tool, exact: true }).click();
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const box = await canvasOf(page).boundingBox();
  if (!box) throw new Error('The canvas has no box');
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 8 });
  await page.mouse.up();
}

test('each tool chosen from the dock draws, and the drawing is stored', async ({ page }) => {
  const id = await openBoard(page, `Tools ${token}`);
  made.push(id);
  const cases: Array<{ pick: () => Promise<void>; type: string }> = [
    { pick: () => pickTool(page, 'Shapes', 'Rectangle'), type: 'rectangle' },
    { pick: () => pickTool(page, 'Shapes', 'Ellipse'), type: 'ellipse' },
    { pick: () => pickTool(page, 'Shapes', 'Diamond'), type: 'diamond' },
    { pick: () => pickTool(page, 'Arrows and lines', 'Arrow'), type: 'arrow' },
    { pick: () => pickTool(page, 'Arrows and lines', 'Line'), type: 'line' },
    { pick: () => pickTool(page, 'Draw', 'Pen'), type: 'freedraw' },
  ];
  let row = 0;
  for (const { pick, type } of cases) {
    await pick();
    const y = 120 + row * 90;
    await drag(page, { x: 200, y }, { x: 360, y: y + 60 });
    await expect.poll(async () => liveOfType(await boardOf(page, id), type).length, { timeout: 15_000 }).toBeGreaterThan(0);
    row += 1;
  }
  await page.reload();
  await waitForCanvas(page);
  const stored = await boardOf(page, id);
  for (const { type } of cases) expect(liveOfType(stored, type).length).toBeGreaterThan(0);
});

test('the dock lists the tools with their keys and is one tab stop moved with Up and Down', async ({ page }) => {
  const id = await openBoard(page, `Keys ${token}`);
  made.push(id);
  for (const name of ['Select', 'Hand', 'Shapes', 'Arrows and lines', 'Draw', 'Text', 'Sticky note', 'Image', 'Eraser']) {
    await expect(dock(page).getByRole('button', { name, exact: true }), name).toBeVisible();
  }
  await expect(dock(page).locator('[data-toolbar-item]')).toHaveCount(9);
  for (const name of ['Library', 'More tools']) await expect(dock(page).getByRole('button', { name, exact: true }), name).toHaveCount(0);
  const stops = dock(page).locator('[data-toolbar-item][tabindex="0"]');
  await expect(stops).toHaveCount(1);
  await dock(page).getByRole('button', { name: 'Hand' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(dock(page).getByRole('button', { name: 'Shapes', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(dock(page).locator('[data-toolbar-item]').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(dock(page).getByRole('button', { name: 'Select' })).toBeFocused();
  await expect(stops).toHaveCount(1);

  // Choosing a tool with Enter hands the keyboard back to the canvas; the tool shows as pressed.
  await dock(page).getByRole('button', { name: 'Hand' }).focus();
  await page.keyboard.press('Enter');
  await expect(dock(page).getByRole('button', { name: 'Hand' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.excalidraw') !== null)).toBe(true);
  // Excalidraw's own shortcuts keep working and the dock follows.
  await page.keyboard.press('v');
  await expect(dock(page).getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
});

test('the style bar appears only above a selection and goes when it is cleared', async ({ page }) => {
  await wide(page);
  const id = await openBoard(page, `Bar ${token}`, twoRectangles());
  made.push(id);
  await expect(styleBar(page)).toHaveCount(0);
  await selectAll(page);
  await expect(styleBar(page)).toBeVisible();
  for (const name of ['Fill Ink', 'Fill Pink', 'Fill Purple', 'Fill Yellow', 'Fill Green', 'Fill Blue', 'More colors', 'Stroke width', 'Sketchy or clean', 'Bring forward', 'Link', 'Delete']) {
    await expect(styleBar(page).getByRole('button', { name, exact: true }), name).toBeVisible();
  }
  await canvasOf(page).click({ position: { x: 8, y: 300 } });
  await expect(styleBar(page)).toHaveCount(0);
});

test('a fill from the bar reaches the stored shapes; sketchy or clean sets roughness; delete removes them', async ({ page }) => {
  await wide(page);
  const id = await openBoard(page, `Fill ${token}`, twoRectangles());
  made.push(id);
  await selectAll(page);
  await styleBar(page).getByRole('button', { name: 'Fill Pink', exact: true }).click();
  await expect.poll(async () => Object.values((await boardOf(page, id)).elements).map((e) => (e as { backgroundColor?: string }).backgroundColor), { timeout: 15_000 }).toEqual(['#f8dfea', '#f8dfea']);
  await styleBar(page).getByRole('button', { name: 'Sketchy or clean' }).click();
  await expect.poll(async () => Object.values((await boardOf(page, id)).elements).map((e) => (e as { roughness?: number }).roughness), { timeout: 15_000 }).toEqual([0, 0]);
  await styleBar(page).getByRole('button', { name: 'Delete' }).click();
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(0);
});

test('a style change from More colors reaches the stored elements, and the next shape gets it too', async ({ page }) => {
  await wide(page);
  const id = await openBoard(page, `Style ${token}`, twoRectangles());
  made.push(id);
  await selectAll(page);
  await styleBar(page).getByRole('button', { name: 'More colors' }).click();
  await page.getByRole('button', { name: 'Stroke: Blue' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => Object.values((await boardOf(page, id)).elements).map((e) => e.strokeColor), { timeout: 15_000 }).toEqual(['#3f7fd1', '#3f7fd1']);

  await pickTool(page, 'Shapes', 'Rectangle');
  await drag(page, { x: 160, y: 420 }, { x: 260, y: 500 });
  await expect.poll(async () => Object.values((await boardOf(page, id)).elements).filter((e) => e.strokeColor === '#3f7fd1').length, { timeout: 15_000 }).toBe(3);
});

test('align left puts two shapes on the same edge', async ({ page }) => {
  await wide(page);
  const id = await openBoard(page, `Align ${token}`, twoRectangles());
  made.push(id);
  await selectAll(page);
  await styleBar(page).getByRole('button', { name: 'More style and arrange' }).click();
  await page.getByRole('button', { name: 'Align left' }).click();
  await expect
    .poll(async () => Object.values((await boardOf(page, id)).elements).map((e) => (e as { x?: number }).x), { timeout: 15_000 })
    .toEqual([-320, -320]);
});

test('the More style and arrange panel is a 264 px grid of drawn tiles that restyle the selection', async ({ page }) => {
  await wide(page);
  const id = await openBoard(page, `Tiles ${token}`, twoRectangles());
  made.push(id);
  await selectAll(page);
  await styleBar(page).getByRole('button', { name: 'More style and arrange' }).click();
  const panel = page.getByRole('dialog', { name: 'Style and arrange' });
  // The panel pops in; it settles at 264 px.
  await expect.poll(async () => Math.round((await panel.boundingBox())?.width ?? 0)).toBe(264);
  await panel.getByRole('button', { name: 'Cross-hatched' }).click();
  await panel.getByRole('button', { name: 'Dashed' }).click();
  await expect
    .poll(async () => Object.values((await boardOf(page, id)).elements).map((e) => [(e as { fillStyle?: string }).fillStyle, (e as { strokeStyle?: string }).strokeStyle, (e as { backgroundColor?: string }).backgroundColor !== 'transparent']), { timeout: 15_000 })
    .toEqual([['cross-hatch', 'dashed', true], ['cross-hatch', 'dashed', true]]);
  await expect(panel.getByRole('button', { name: 'Cross-hatched' })).toHaveAttribute('aria-pressed', 'true');
  for (const name of ['Send to back', 'Bring to front', 'Duplicate', 'Lock', 'Align left', 'Align bottom']) await expect(panel.getByRole('button', { name, exact: true }), name).toBeVisible();
});

test('a sticky note is a tool: the button and the S key each add a note with its text', async ({ page }) => {
  const id = await openBoard(page, `Sticky ${token}`);
  made.push(id);
  await dock(page).getByRole('button', { name: 'Sticky note' }).click();
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(1);
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'text').length, { timeout: 15_000 }).toBe(1);
  await expect(styleBar(page)).toBeVisible();
  await canvasOf(page).click({ position: { x: 8, y: 300 } });
  await page.keyboard.press('s');
  await expect.poll(async () => liveOfType(await boardOf(page, id), 'rectangle').length, { timeout: 15_000 }).toBe(2);
});

test('the zoom pill and the minimap move the view', async ({ page }) => {
  const id = await openBoard(page, `View ${token}`, twoRectangles());
  made.push(id);
  const zoom = page.getByRole('group', { name: 'Zoom' });
  const level = zoom.getByRole('button', { name: /^Zoom \d+%/ });
  await zoom.getByRole('button', { name: 'Zoom in' }).click();
  expect(parseInt(await level.innerText(), 10)).toBeGreaterThan(100);
  await level.click();
  await expect(level).toHaveText('100%');
  await zoom.getByRole('button', { name: 'Zoom out' }).click();
  expect(parseInt(await level.innerText(), 10)).toBeLessThan(100);
  await zoom.getByRole('button', { name: 'Fit to content' }).click();

  const minimap = page.getByTestId('whiteboard-minimap');
  await expect(minimap).toBeVisible();
  const view = () => canvasOf(page).screenshot();
  const before = await view();
  const mapBox = await minimap.boundingBox();
  if (!mapBox) throw new Error('No minimap box');
  await page.mouse.click(mapBox.x + 12, mapBox.y + 12);
  await expect.poll(async () => !(await view()).equals(before)).toBe(true);
  await expect(page.getByRole('group', { name: 'History' }).getByRole('button', { name: 'Undo' })).toBeVisible();
});

test('export and search are in the Export and more menu, not on the toolbar', async ({ page }) => {
  const id = await openBoard(page, `Export ${token}`, twoRectangles());
  made.push(id);
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find in board' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Export and more' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export as PNG' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^Export .*\.png$/);
  const stream = await download.createReadStream();
  const head: Buffer[] = [];
  for await (const chunk of stream) {
    head.push(chunk as Buffer);
    break;
  }
  expect(Buffer.concat(head).subarray(1, 4).toString()).toBe('PNG');
});

test('the grid toggles from the menu', async ({ page }) => {
  const id = await openBoard(page, `Grid ${token}`);
  made.push(id);
  await page.getByRole('button', { name: 'Export and more' }).click();
  await page.getByRole('menuitemradio', { name: 'Grid' }).click();
  await page.getByRole('button', { name: 'Export and more' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Grid' })).toHaveAttribute('aria-checked', 'true');
});

test('a group button draws the tool used last and opens a flyout with the keys', async ({ page }) => {
  const id = await openBoard(page, `Flyout ${token}`);
  made.push(id);
  const shapes = dock(page).getByRole('button', { name: 'Shapes', exact: true });
  await shapes.click();
  await expect(shapes).toHaveAttribute('aria-expanded', 'true');
  const flyout = page.getByRole('menu', { name: 'Shapes' });
  await expect(flyout.getByRole('menuitemradio')).toHaveCount(3);
  await expect(flyout).toHaveText('RDO');
  await flyout.getByRole('menuitemradio', { name: 'Diamond' }).click();
  await expect(flyout).toHaveCount(0);
  await expect(shapes).toHaveAttribute('aria-pressed', 'true');
  await expect(shapes).toHaveAttribute('title', 'Shapes (D)');
  // The key of a tool in a group still picks it directly.
  await page.keyboard.press('v');
  await expect(shapes).toHaveAttribute('aria-pressed', 'false');
  await expect(shapes).toHaveAttribute('title', 'Shapes (D)');
});

test('find in board selects the element holding the text', async ({ page }) => {
  const id = await openBoard(page, `Find ${token}`, twoRectangles());
  made.push(id);
  await dock(page).getByRole('button', { name: 'Text' }).click();
  const box = await canvasOf(page).boundingBox();
  if (!box) throw new Error('No canvas box');
  await page.mouse.click(box.x + 200, box.y + 450);
  await page.keyboard.type('needle in a board');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export and more' }).click();
  await page.getByRole('menuitem', { name: 'Find in board' }).click();
  await page.getByRole('textbox', { name: 'Find text in board' }).fill('NEEDLE');
  await page.keyboard.press('Enter');
  await expect(page.getByText('1 of 1')).toBeVisible();
});

test('the phone dock has 44 px targets and a More sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await openBoard(page, `Phone ${token}`);
  made.push(id);
  const bar = phoneBar(page);
  await expect(bar).toBeVisible();
  for (const name of ['Select', 'Hand', 'Rectangle', 'Draw', 'Text', 'More tools']) {
    const box = await bar.getByRole('button', { name, exact: true }).boundingBox();
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(43.5);
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(43.5);
  }
  await bar.getByRole('button', { name: 'More tools' }).click();
  await expect(page.getByRole('button', { name: 'Eraser' })).toBeVisible();
  await page.getByRole('button', { name: 'Eraser' }).click();
  await expect(bar.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'false');
});

test('the phone opens its style sheet on selection, with drawn tiles, and the Style button opens it again', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await openBoard(page, `Phone style ${token}`, twoRectangles());
  made.push(id);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await selectAll(page);
  const sheet = page.getByRole('dialog').first();
  await expect(sheet).toBeVisible();
  // The style tiles, 44 px tall, not text rows.
  const tile = sheet.getByRole('button', { name: 'Hatched', exact: true });
  await expect(tile).toBeVisible();
  expect((await tile.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  await expect(sheet.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await phoneBar(page).getByRole('button', { name: 'Style', exact: true }).click();
  await expect(page.getByRole('dialog').first()).toBeVisible();
});

test('the dock fits a 600 px tall window without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const id = await openBoard(page, `Short ${token}`);
  made.push(id);
  // By test id: in a window this narrow the docked bar has a toolbar of its own with the same name.
  const tools = page.getByTestId('whiteboard-tool-dock');
  await expect(tools).toBeVisible();
  const { scrollHeight, clientHeight } = await tools.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  expect(scrollHeight).toBeLessThanOrEqual(clientHeight);
  for (const name of ['Select', 'Text', 'Eraser']) await expect(tools.getByRole('button', { name, exact: true })).toBeInViewport();
});

test('the dock, pills and style bar pass axe in light and dark mode', async ({ page }) => {
  await wide(page);
  const id = await openBoard(page, `Axe ${token}`, twoRectangles());
  await selectAll(page);
  await expect(styleBar(page)).toBeVisible();
  made.push(id);
  // Colors fade between themes; axe reads whatever the fade has reached, so the fade is switched off for the scan.
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), scheme === 'dark');
    const result = await new AxeBuilder({ page }).include('[role="toolbar"]').include('[data-testid="whiteboard-minimap"]').analyze();
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`), scheme).toEqual([]);
  }
});

test('no request leaves for a third-party host while a board is open', async ({ page, baseURL }) => {
  const foreign: string[] = [];
  const blocked = new Set<string>();
  const origin = new URL(baseURL ?? 'http://localhost').origin;
  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith('http') && new URL(url).origin !== origin) foreign.push(url);
  });
  // Excalidraw lists its CDN after our own font URL in every font face, and Chrome checks each listed URL against the
  // page's Content-Security-Policy when the face is made. The policy (font-src 'self') stops those in the browser: they
  // never leave, so they are not counted. Anything that does go out still fails the test.
  page.on('requestfailed', (request) => {
    if (request.failure()?.errorText === 'csp') blocked.add(request.url());
  });
  const id = await openBoard(page, `Hosts ${token}`);
  made.push(id);
  await dock(page).getByRole('button', { name: 'Text' }).click();
  await drag(page, { x: 300, y: 300 }, { x: 420, y: 340 });
  await page.keyboard.type('Hello');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  expect(foreign.filter((url) => !blocked.has(url))).toEqual([]);
});
