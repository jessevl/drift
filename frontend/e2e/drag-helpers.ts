/**
 * @file drag-helpers.ts
 * @description A drag that works for HTML5 drag and drop under load. Playwright's own `locator.dragTo` presses, jumps to the target
 * in one move and releases: Chromium then sometimes starts the drag too late for the drop to register on a busy machine. This helper
 * hovers the source first (which waits for it to stop moving), nudges the pointer to start the drag, travels in steps, lets the
 * target see a second `dragover`, and releases.
 * Used by: the drag specs (tasks-board, tasks-agenda, drive, albums, bases-views, smart-folders, smart-places, bases-charts-dashboard).
 */
import type { Locator, Page } from '@playwright/test';

interface Point {
  x: number;
  y: number;
}

async function pointIn(locator: Locator, position?: Point): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('drag: element has no layout');
  return position ? { x: box.x + position.x, y: box.y + position.y } : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The drag up to the target, with the button still down: for specs that look at the drag state (the gap, the slot) before the drop. */
export async function dragHover(
  page: Page,
  source: Locator,
  target: Locator,
  options: { sourcePosition?: Point; targetPosition?: Point } = {},
): Promise<void> {
  await source.hover({ position: options.sourcePosition });
  const from = await pointIn(source, options.sourcePosition);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 });
  // The target may have moved while the drag started (a listing refresh), so it is measured after the nudge.
  const to = await pointIn(target, options.targetPosition);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.move(to.x + 1, to.y + 1, { steps: 2 });
}

export async function dragTo(
  page: Page,
  source: Locator,
  target: Locator,
  options: { sourcePosition?: Point; targetPosition?: Point } = {},
): Promise<void> {
  await dragHover(page, source, target, options);
  await page.mouse.up();
}
