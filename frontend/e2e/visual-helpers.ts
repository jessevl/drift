/**
 * @file visual-helpers.ts
 * @description What a snapshot waits for before it is taken. `document.fonts.ready` resolves for the fonts the page has asked
 * for so far, and a face the first paint did not need (a weight used by a later row) starts loading after it: the first
 * screenshot of a file then shows fallback metrics ("text and size drift", light mode first because it runs first). This loads every
 * declared face, waits for them, and lets two frames pass so the layout that depends on them is drawn.
 * Used by: shell-visual.spec.ts, smart-visual.spec.ts and table-visual.spec.ts (`settleAnimations`: table-visual.spec.ts, bases-transfer-visual.spec.ts).
 */
import type { Page } from '@playwright/test';

export async function settleFonts(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load().catch(() => face)));
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

/** Lets a dialog's or sheet's opening animation finish: an axe scan taken mid-fade reads blended colors and reports contrast failures that the settled dialog does not have. */
export async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => animation))));
}
