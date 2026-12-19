/**
 * @file thumbSizes.test.ts
 * @description Tests which thumbnails count as a picture at row size: photos and videos do, a document's white first page does not.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { hasPicture } from './thumbSizes';

const thumbs = { s: 'x' };

describe('hasPicture', () => {
  it('shows photos, videos and native items that have a thumbnail', () => {
    expect(hasPicture({ type: 'file', name: 'a.jpg', mime: 'image/jpeg', thumbs })).toBe(true);
    expect(hasPicture({ type: 'file', name: 'a.mp4', mime: 'video/mp4', thumbs })).toBe(true);
    expect(hasPicture({ type: 'whiteboard', name: 'b.dboard', mime: '', thumbs })).toBe(true);
  });
  it('keeps the glyph for documents and for files without a thumbnail', () => {
    expect(hasPicture({ type: 'file', name: 'a.pdf', mime: 'application/pdf', thumbs })).toBe(false);
    expect(hasPicture({ type: 'file', name: 'a.jpg', mime: 'image/jpeg', thumbs: null })).toBe(false);
  });
});
