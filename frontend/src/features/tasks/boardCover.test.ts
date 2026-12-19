/**
 * @file boardCover.test.ts
 * @description Tests the board card's cover: the first linked image with a thumbnail, and nothing for other links, trashed files or images without one.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { coverOf } from './boardCover';

const image = (id: string, extra: Record<string, unknown> = {}) => makeItem({ id, type: 'file', name: `${id}.png`, mime: 'image/png', thumbs: { s: 'h' }, ...extra });
const link = (id: string, type: 'file' | 'page' = 'file') => ({ type, id, title: id });

describe('coverOf', () => {
  it('is the first linked image that has a thumbnail', () => {
    const items = { a: makeItem({ id: 'a', type: 'file', name: 'a.pdf', mime: 'application/pdf', thumbs: { s: 'h' } }), b: image('b', { thumbs: null }), c: image('c'), d: image('d') };
    expect(coverOf({ linkedItems: [link('a'), link('b'), link('c'), link('d')] }, items)?.id).toBe('c');
  });

  it('ignores pages, trashed files and links to items this device does not hold', () => {
    const items = { p: image('p'), t: image('t', { deleted: '2026-10-01T00:00:00Z' }) };
    expect(coverOf({ linkedItems: [link('p', 'page'), link('t'), link('missing')] }, items)).toBeUndefined();
    expect(coverOf({}, items)).toBeUndefined();
  });
});
