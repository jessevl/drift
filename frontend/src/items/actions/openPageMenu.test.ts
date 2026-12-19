/**
 * @file openPageMenu.test.ts
 * @description Tests the order of the menu of an open page: page actions lead, Open and Download leave the quick row, Download goes under More.
 */
import { describe, expect, it } from 'vitest';
import type { MenuEntry } from '../ui/MenuList';
import { forOpenPage } from './openPageMenu';

const entry = (id: string, extra: Partial<MenuEntry> = {}): MenuEntry => ({ id, label: id, onSelect: () => undefined, ...extra });

describe('forOpenPage', () => {
  const menu = [
    entry('open', { quick: true }),
    entry('share', { quick: true }),
    entry('star', { quick: true }),
    entry('download', { quick: true }),
    entry('rename', { divider: true }),
    entry('move-to'),
    entry('duplicate'),
    entry('add-subpage'),
    entry('tag', { divider: true }),
    entry('versions'),
    entry('export-markdown'),
    entry('color'),
    entry('cover'),
    entry('more', { divider: true, submenu: [entry('copy')] }),
    entry('info'),
    entry('delete', { danger: true, divider: true }),
  ];
  const ids = forOpenPage(menu).map((e) => e.id);

  it('leads with the page actions after the quick row', () => {
    expect(ids.slice(0, 2)).toEqual(['share', 'star']);
    expect(ids.slice(2, 9)).toEqual(['add-subpage', 'export-markdown', 'color', 'cover', 'versions', 'move-to', 'duplicate']);
  });
  it('has no Open and no Download in the main list, and Download under More', () => {
    expect(ids).not.toContain('open');
    expect(ids).not.toContain('download');
    const more = forOpenPage(menu).find((e) => e.id === 'more');
    expect(more?.submenu?.map((e) => e.id)).toEqual(['download', 'copy']);
  });
  it('keeps the rest and the trash last', () => {
    expect(ids.slice(9)).toEqual(['rename', 'tag', 'more', 'info', 'delete']);
  });
});
