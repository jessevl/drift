/**
 * @file dropRules.test.ts
 * @description Tests which drops are allowed (a folder into a folder, never into itself or its own subfolders, never a system folder, never into a page or file) and the wording of the drop hint.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { dropHintText, dropRefusal, referenceHintText, referenceRefusal } from './dropRules';

const note = makeItem({ id: 'note', type: 'page', parent: '', path: '/' });
const folderA = makeItem({ id: 'a', type: 'folder', parent: '', path: '/' });
const folderB = makeItem({ id: 'b', type: 'folder', parent: 'a', path: '/a/' });
const deep = makeItem({ id: 'c', type: 'folder', parent: 'b', path: '/a/b/' });
const file = makeItem({ id: 'f', type: 'file', parent: 'a', path: '/a/' });
const pages = makeItem({ id: 'pages', type: 'folder', parent: '', path: '/', system: 'pages' });

const container = (item: typeof folderA) => ({ id: item.id, type: item.type, path: item.path });

describe('dropRefusal', () => {
  it('allows items into a folder and into the workspace root', () => {
    expect(dropRefusal([note], container(folderA), false)).toBeNull();
    expect(dropRefusal([file], null, false)).toBeNull();
    expect(dropRefusal([note, folderB], container(makeItem({ id: 'z', type: 'folder', path: '/' })), false)).toBeNull();
  });

  it('refuses an item dropped on itself', () => {
    expect(dropRefusal([folderA], container(folderA), false)).toBe('self');
    expect(dropRefusal([note, folderA], container(folderA), false)).toBe('self');
  });

  it('refuses a folder dropped into one of its own subfolders, for a move and a copy', () => {
    expect(dropRefusal([folderA], container(folderB), false)).toBe('descendant');
    expect(dropRefusal([folderA], container(deep), true)).toBe('descendant');
  });

  it('lets pages and page folders be dropped onto a plain page, but nothing else', () => {
    const target = makeItem({ id: 'p', type: 'page', parent: '', path: '/' });
    const pageFolder = makeItem({ id: 'pf', type: 'folder', index: 'pf-i', parent: '', path: '/' });
    expect(dropRefusal([note], container(target), false)).toBeNull();
    expect(dropRefusal([note, pageFolder], container(target), false)).toBeNull();
    expect(dropRefusal([folderA], container(target), false)).toBe('type');
    expect(dropRefusal([file], container(target), false)).toBe('type');
    expect(dropRefusal([target], container(target), false)).toBe('self');
    const inside = makeItem({ id: 'in', type: 'page', parent: 'pf', path: '/pf/' });
    expect(dropRefusal([pageFolder], container(inside), false)).toBe('descendant');
  });

  it('lets a page folder take only pages and page folders, as a page does', () => {
    const pageFolder = { id: 'pf', type: 'folder' as const, path: '/', index: 'ix' };
    expect(dropRefusal([makeItem({ id: 'p', type: 'page' })], pageFolder, false)).toBeNull();
    expect(dropRefusal([makeItem({ id: 'sub', type: 'folder', index: 'six' })], pageFolder, false)).toBeNull();
    expect(dropRefusal([makeItem({ id: 'f', type: 'folder' })], pageFolder, false)).toBe('type');
    expect(dropRefusal([makeItem({ id: 'b', type: 'whiteboard' })], pageFolder, true)).toBe('type');
  });

  it('refuses a drop into something that holds nothing (a page, a file)', () => {
    expect(dropRefusal([folderA], container(makeItem({ id: 'p', type: 'page', path: '/' })), false)).toBe('type');
    expect(dropRefusal([note], container(makeItem({ id: 't', type: 'tasks', path: '/' })), false)).toBe('type');
    expect(dropRefusal([note], container(file), false)).toBe('type');
  });

  it('refuses to move items into the folder they are already in, but allows a copy there', () => {
    expect(dropRefusal([folderB], container(folderA), false)).toBe('same-folder');
    expect(dropRefusal([note], null, false)).toBe('same-folder');
    expect(dropRefusal([note], null, true)).toBeNull();
    // One item that does move makes the drop worth doing.
    expect(dropRefusal([folderB, note], container(folderA), false)).toBeNull();
  });

  it('never moves or copies a system folder', () => {
    expect(dropRefusal([pages], container(folderA), false)).toBe('system');
    expect(dropRefusal([note, pages], container(folderA), true)).toBe('system');
  });

  it('refuses an empty drag', () => {
    expect(dropRefusal([], container(folderA), false)).toBe('type');
  });
});

describe('dropHintText', () => {
  it('says what the drop does', () => {
    expect(dropHintText(3, 'Kitchen', false, null)).toBe('Move 3 items to Kitchen');
    expect(dropHintText(1, 'Photos', true, null)).toBe('Copy 1 item to Photos');
  });

  it('gives the reason when the drop is refused', () => {
    expect(dropHintText(1, 'Kitchen', false, 'self')).toMatch(/itself/);
    expect(dropHintText(2, 'Kitchen', false, 'descendant')).toMatch(/own folders/);
    expect(dropHintText(2, 'Kitchen', false, 'same-folder')).toMatch(/Already/);
    expect(dropHintText(2, 'Kitchen', false, 'system')).toMatch(/stay where they are/);
  });
});

describe('referenceRefusal (dropping photos on an album)', () => {
  const photo = makeItem({ id: 'p1', type: 'file', mime: 'image/jpeg' });
  const clip = makeItem({ id: 'p2', type: 'file', mime: 'video/mp4' });
  const pdf = makeItem({ id: 'd', type: 'file', mime: 'application/pdf' });
  const manual = makeItem({ id: 'al', type: 'album', excerpt: 'Album' });
  const smartAlbum = makeItem({ id: 'sa', type: 'album', excerpt: 'Smart album · favorites' });

  it('takes photos and videos, as references', () => {
    expect(referenceRefusal([photo, clip], manual)).toBeNull();
    expect(referenceHintText(2, 'Lisbon', null)).toBe('Add 2 photos to Lisbon');
    expect(referenceHintText(1, 'Lisbon', null)).toBe('Add 1 photo to Lisbon');
  });

  it('refuses anything else, and a smart album refuses even a photo', () => {
    expect(referenceRefusal([photo, pdf], manual)).toBe('photos-only');
    expect(referenceRefusal([folderA], manual)).toBe('photos-only');
    expect(referenceRefusal([photo], smartAlbum)).toBe('smart-album');
    expect(referenceHintText(1, 'x', 'smart-album')).toBe('A smart album fills itself from its rules');
  });

  it('an album is no container: it accepts no children', () => {
    expect(dropRefusal([photo], { id: 'al', type: 'album', path: '/' }, false)).toBe('type');
  });
});
