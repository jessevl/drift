/**
 * @file pageFolders.test.ts
 * @description Tests how page folders are listed (as their index page, `.dpages` with subpages and `.dpage` without) and opened (the page's view).
 */
import { describe, expect, it } from 'vitest';
import { hrefOf } from './hrefs';
import { asListed, isPageFolder, listedNameOf, pageFileName } from './pageFolders';
import { splitExtension } from './registry';

const folder = { id: 'f', type: 'folder' as const, name: 'Budget', index: 'p', nativeCount: 3 };
const lone = { ...folder, nativeCount: 1 };

describe('page folders in listings', () => {
  it('is a folder with an index', () => {
    expect(isPageFolder(folder)).toBe(true);
    expect(isPageFolder({ ...folder, index: '' })).toBe(false);
    expect(isPageFolder({ type: 'page', index: '' })).toBe(false);
  });

  it('is listed as .dpages with subpages and .dpage without, and plain items are left alone', () => {
    expect(asListed(folder).name).toBe('Budget.dpages');
    expect(asListed(lone).name).toBe('Budget.dpage');
    expect(asListed(asListed(folder)).name).toBe('Budget.dpages');
    const plain = { id: 'g', type: 'folder' as const, name: 'Plain', index: '', nativeCount: 0 };
    expect(asListed(plain)).toBe(plain);
    expect(pageFileName('Notes', true)).toBe('Notes.dpages');
  });

  it('splits its listed name like the page it stands for', () => {
    expect(splitExtension(asListed(folder).name, 'folder')).toEqual({ base: 'Budget', ext: '.dpages' });
    expect(splitExtension(asListed(lone).name, 'folder')).toEqual({ base: 'Budget', ext: '.dpage' });
    expect(splitExtension('Plain', 'folder')).toEqual({ base: 'Plain', ext: '' });
  });

  it('opens the index page, not the folder', () => {
    expect(hrefOf(folder)).toBe('/i/p');
    expect(hrefOf({ id: 'g', type: 'folder', index: '' })).toBe('/drive/f/g');
    expect(hrefOf({ id: 'x', type: 'page' })).toBe('/i/x');
  });
});

describe('listedNameOf', () => {
  const page = { id: 'p', name: 'Budget.dpage', parent: 'f' };

  it('shows the index page of a folder with subpages as .dpages, as the folder is', () => {
    expect(listedNameOf(page, { f: folder })).toBe('Budget.dpages');
  });

  it('keeps .dpage for a page without subpages, a plain page and one in another page folder', () => {
    expect(listedNameOf(page, { f: lone })).toBe('Budget.dpage');
    expect(listedNameOf({ ...page, parent: '' }, {})).toBe('Budget.dpage');
    expect(listedNameOf({ ...page, id: 'sub' }, { f: folder })).toBe('Budget.dpage');
  });
});
