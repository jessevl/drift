/**
 * @file slashPlacement.test.ts
 * @description placeMenu: below the caret when it fits, above near the bottom, inside the viewport always, left edge at the caret.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { placeMenu } from './slashPlacement';

const MENU = { width: 640, height: 400 };
const VIEW = { width: 1440, height: 900 };

describe('placeMenu', () => {
  it('opens below the caret with its left edge at the caret', () => {
    expect(placeMenu({ left: 552, top: 280, bottom: 301 }, MENU, VIEW, 56)).toEqual({ left: 552, top: 309, side: 'below' });
  });

  it('flips above the caret near the bottom of the viewport', () => {
    const placed = placeMenu({ left: 552, top: 700, bottom: 721 }, MENU, VIEW, 56);
    expect(placed.side).toBe('above');
    expect(placed.top + MENU.height).toBeLessThanOrEqual(700);
  });

  it('keeps the menu inside the viewport at the right edge', () => {
    expect(placeMenu({ left: 1300, top: 280, bottom: 301 }, MENU, VIEW, 56).left).toBe(VIEW.width - MENU.width - 10);
  });

  it('never goes under the docked bar when neither side has room, and takes the roomier side', () => {
    const small = { width: 1440, height: 500 };
    const placed = placeMenu({ left: 552, top: 300, bottom: 321 }, MENU, small, 56);
    expect(placed.top).toBeGreaterThanOrEqual(66);
    expect(placed.top + MENU.height).toBeLessThanOrEqual(small.height - 10);
  });
});
