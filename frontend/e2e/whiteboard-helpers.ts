/**
 * @file whiteboard-helpers.ts
 * @description Shared steps of the whiteboard e2e specs: make a board through the record API and open it, read its stored document, find the canvas, draw a rectangle from the toolbar, open a second signed-in client.
 */
import { expect, type Browser, type Page } from '@playwright/test';
import { TIMEOUTS, openSignedIn } from './test-config';
import { DEMO_STATE } from './ports';
import { createItem, recordOf, session } from './page-helpers';

export interface StoredElement {
  type: string;
  isDeleted?: boolean;
  strokeColor?: string;
  version?: number;
}
export interface StoredBoard {
  elements: Record<string, StoredElement>;
  files: Record<string, { asset?: string }>;
}

export async function boardOf(page: Page, id: string): Promise<StoredBoard> {
  // A board made from a template reaches the server through the sync queue: until it has, the record is a 404 and a poll that calls this would throw.
  const { token } = await session(page);
  await expect
    .poll(async () => (await page.request.get(`/api/collections/items/records/${id}`, { headers: { Authorization: token }, params: { fields: 'id' } })).status(), { timeout: 15_000 })
    .toBe(200);
  const raw = (await recordOf(page, id, 'doc')).doc;
  // A board nobody has drawn on has no document yet.
  const doc = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<StoredBoard> | null;
  return { elements: doc?.elements ?? {}, files: doc?.files ?? {} };
}

/** The ids of the live elements of a type on the stored board. */
export const liveOfType = (board: StoredBoard, type: string): string[] =>
  Object.entries(board.elements ?? {})
    .filter(([, element]) => element.type === type && !element.isDeleted)
    .map(([id]) => id);

export const canvasOf = (page: Page) => page.locator('.excalidraw canvas.interactive').first();

export async function waitForCanvas(page: Page): Promise<void> {
  await expect(canvasOf(page)).toBeVisible({ timeout: TIMEOUTS.navigation });
}

/** Makes a board through the record API (named for this test) and opens it. */
export async function openBoard(page: Page, name: string, doc?: unknown): Promise<string> {
  await openSignedIn(page, '/drive');
  await expect(page.getByRole('main')).toBeVisible({ timeout: TIMEOUTS.navigation });
  const id = await createItem(page, { type: 'whiteboard', name: `${name}.dboard`, ...(doc === undefined ? {} : { doc }) });
  await page.goto(`/i/${id}`);
  await waitForCanvas(page);
  return id;
}

/** Draws a rectangle with the dock's Shapes flyout and a drag across the canvas (positions are inside the canvas). */
export async function drawRectangle(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.getByRole('button', { name: 'Shapes' }).click();
  await page.getByRole('menuitemradio', { name: 'Rectangle' }).click();
  const box = await canvasOf(page).boundingBox();
  if (!box) throw new Error('The canvas has no box');
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 8 });
  await page.mouse.up();
}

export async function secondClient(browser: Browser, baseURL: string | undefined): Promise<Page> {
  const context = await browser.newContext({ storageState: DEMO_STATE, baseURL, viewport: { width: 1900, height: 900 } });
  return context.newPage();
}


/** One rectangle element (version 1) as a stored element. */
/** A rectangle element at version 1 (stored as the document keeps it). */
export const rectangleElement = (id: string, x: number, y: number, strokeColor = '#1e1e1e', index = 'a0') => ({
  id, type: 'rectangle', x, y, width: 240, height: 140, angle: 0, strokeColor, backgroundColor: 'transparent', fillStyle: 'solid',
  strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, index, roundness: { type: 3 }, seed: 11,
  version: 1, versionNonce: 1000, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
});

/** A board document holding the given elements. */
export const boardDocOf = (...elements: Array<{ id: string }>) => ({ elements: Object.fromEntries(elements.map((element) => [element.id, element])), appState: {}, files: {} });

/** A board with one rectangle, drawn at the center of the canvas. */
export const oneRectangle = (id: string) => boardDocOf(rectangleElement(id, 0, 0));
