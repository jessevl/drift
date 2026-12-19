import { describe, expect, it } from 'vitest';
import { displayName, shownName, withoutNativeExtension } from '@/items/registry';
import { ITEM_TYPES, ITEM_TYPE_SPECS } from '@/generated/itemTypes';

describe('displayName', () => {
  it('hides the extension of every native type outside Drive and dims it in Drive', () => {
    for (const type of ITEM_TYPES) {
      const ext = ITEM_TYPE_SPECS[type].extension;
      if (ext === null) continue;
      expect(displayName(`Budget${ext}`, type, 'app')).toEqual({ text: 'Budget', ext: '' });
      expect(displayName(`Budget${ext}`, type, 'drive')).toEqual({ text: 'Budget', ext });
      expect(shownName(`Budget${ext}`, type)).toBe('Budget');
    }
  });

  it('hides .dpages (a page with subpages) outside Drive', () => {
    expect(shownName('Trip.dpages', 'folder')).toBe('Trip');
    expect(displayName('Trip.dpages', 'folder', 'drive')).toEqual({ text: 'Trip', ext: '.dpages' });
  });

  it('keeps dots inside the base name', () => {
    expect(shownName('v1.2 notes.dpage', 'page')).toBe('v1.2 notes');
    expect(displayName('v1.2 notes.dpage', 'page', 'drive')).toEqual({ text: 'v1.2 notes', ext: '.dpage' });
  });

  it('keeps the extension of uploaded files everywhere', () => {
    expect(shownName('photo.jpg', 'file')).toBe('photo.jpg');
    expect(shownName('report.final.pdf', 'file')).toBe('report.final.pdf');
    expect(displayName('report.pdf', 'file', 'app')).toEqual({ text: 'report', ext: '.pdf' });
  });

  it('leaves folder names alone', () => {
    expect(shownName('Trips 2.0', 'folder')).toBe('Trips 2.0');
  });

  it('removes a native extension from text without a type', () => {
    expect(withoutNativeExtension('Groceries.dtasks')).toBe('Groceries');
    expect(withoutNativeExtension('photo.jpg')).toBe('photo.jpg');
    expect(withoutNativeExtension('Folder')).toBe('Folder');
  });
});
