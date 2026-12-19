/**
 * @file revealStore.test.ts
 * @description Tests the reveal request: it is kept until answered and is stale after a few seconds.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { isFresh, useRevealStore } from './revealStore';

describe('revealStore', () => {
  it('holds the asked-for id until it is cleared', () => {
    useRevealStore.getState().reveal('a');
    expect(useRevealStore.getState().id).toBe('a');
    useRevealStore.getState().clear();
    expect(useRevealStore.getState().id).toBeNull();
  });

  it('drops requests older than ten seconds', () => {
    expect(isFresh(1000, 5000)).toBe(true);
    expect(isFresh(1000, 12_000)).toBe(false);
  });
});
