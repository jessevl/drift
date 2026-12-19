/**
 * @file registry.test.ts
 * @description Tests the type registry lookups: typeFromName, splitExtension, baseName, getTypeDef, isNativeType.
 */
import { describe, expect, it } from 'vitest';
import { ITEM_TYPES } from '@/generated/itemTypes';
import { baseName, docMergeOf, FULLY_SYNCED_TYPES, getCrdtFields, getTypeDef, inDedicatedView, inSyncSet, isContainerType, isNativeType, SKELETON_SYNCED_TYPES, splitExtension, typeFromName, withExtension } from './registry';

describe('typeFromName', () => {
  it.each([
    ['Budget.dpage', 'page'],
    ['Todo.dtasks', 'tasks'],
    ['Sketch.dboard', 'whiteboard'],
    ['Budget.dbase', 'base'],
    ['a.b.dpage', 'page'],
  ] as const)('%s is a %s', (name, type) => {
    expect(typeFromName(name)).toBe(type);
  });

  it('ignores case', () => {
    expect(typeFromName('BUDGET.DPAGE')).toBe('page');
    expect(typeFromName('Plan.DBoard')).toBe('whiteboard');
  });

  it.each(['report.pdf', 'notes.pages', '.dpage', 'page', '', 'tasks', 'x.dpage ', 'photo.jpg'])('%j is a plain file', (name) => {
    expect(typeFromName(name)).toBe('file');
  });
});

describe('splitExtension', () => {
  it('splits native extensions, keeping their case', () => {
    expect(splitExtension('Budget.dpage', 'page')).toEqual({ base: 'Budget', ext: '.dpage' });
    expect(splitExtension('Inbox.dtasks', 'tasks')).toEqual({ base: 'Inbox', ext: '.dtasks' });
    expect(splitExtension('Map.DBOARD', 'whiteboard')).toEqual({ base: 'Map', ext: '.DBOARD' });
    expect(splitExtension('v1.2.dpage', 'page')).toEqual({ base: 'v1.2', ext: '.dpage' });
  });

  it('splits uploaded files at the last dot', () => {
    expect(splitExtension('report.pdf', 'file')).toEqual({ base: 'report', ext: '.pdf' });
    expect(splitExtension('a.tar.gz', 'file')).toEqual({ base: 'a.tar', ext: '.gz' });
  });

  it('gives folders and extensionless names no extension', () => {
    expect(splitExtension('Photos 2026', 'folder')).toEqual({ base: 'Photos 2026', ext: '' });
    expect(splitExtension('v1.2', 'folder')).toEqual({ base: 'v1.2', ext: '' });
    expect(splitExtension('.dpage', 'file')).toEqual({ base: '.dpage', ext: '' });
    expect(splitExtension('.gitignore', 'file')).toEqual({ base: '.gitignore', ext: '' });
    expect(splitExtension('README', 'file')).toEqual({ base: 'README', ext: '' });
  });
});

describe('baseName', () => {
  it('is the name without its extension', () => {
    expect(baseName({ type: 'page', name: 'Budget.dpage' })).toBe('Budget');
    expect(baseName({ type: 'file', name: 'report.pdf' })).toBe('report');
    expect(baseName({ type: 'folder', name: 'Photos 2026' })).toBe('Photos 2026');
  });
});

describe('getTypeDef', () => {
  it('has a definition for every generated type', () => {
    for (const type of ITEM_TYPES) {
      const def = getTypeDef(type);
      expect(def.type).toBe(type);
      expect(def.glyph.icon).toBeTruthy();
    }
  });

  it('describes the folder as the only container', () => {
    expect(ITEM_TYPES.filter((t) => getTypeDef(t).container)).toEqual(['folder']);
    expect(getTypeDef('folder')).toMatchObject({ syncPolicy: 'skeleton', storage: 'none', extension: null });
  });

  it('describes native types with an extension, a package format and full sync', () => {
    for (const type of ['page', 'tasks', 'whiteboard', 'base'] as const) {
      expect(getTypeDef(type)).toMatchObject({ storage: 'doc', syncPolicy: 'full', formatVersion: 1 });
      expect(getTypeDef(type).extension).toBe({ page: ".dpage", tasks: ".dtasks", whiteboard: ".dboard", base: ".dbase" }[type]);
      expect(getTypeDef(type).format).toBe(`drift/${type}`);
    }
  });

  it('syncs files lazily', () => {
    expect(getTypeDef('file')).toMatchObject({ syncPolicy: 'lazy', storage: 'blob' });
  });
});

describe('isNativeType', () => {
  it('is true for types stored in the database', () => {
    expect(ITEM_TYPES.filter(isNativeType)).toEqual(['page', 'tasks', 'whiteboard', 'base', 'smart', 'album']);
  });
});

describe('inSyncSet', () => {
  it('syncs native items whatever their counters', () => {
    for (const type of ['page', 'tasks', 'whiteboard'] as const) {
      expect(inSyncSet({ type })).toBe(true);
      expect(inSyncSet({ type, nativeCount: 0 })).toBe(true);
    }
  });

  it('syncs a folder only when its subtree holds native items or no bytes', () => {
    expect(inSyncSet({ type: 'folder', nativeCount: 1 })).toBe(true);
    expect(inSyncSet({ type: 'folder', nativeCount: 0, size: 12 })).toBe(false);
    expect(inSyncSet({ type: 'folder' })).toBe(false);
    // An empty folder (nothing below it) stays: a folder made on the device must not vanish when the server confirms it.
    expect(inSyncSet({ type: 'folder', nativeCount: 0, size: 0 })).toBe(true);
  });

  it('never syncs files', () => {
    expect(inSyncSet({ type: 'file', nativeCount: 5 })).toBe(false);
  });

  it('is derived from the sync policy lists', () => {
    expect(FULLY_SYNCED_TYPES).toEqual(['page', 'tasks', 'whiteboard', 'base', 'smart', 'album']);
    expect(SKELETON_SYNCED_TYPES).toEqual(['folder']);
  });
});

describe('getCrdtFields', () => {
  it('lists the client-writable fields for every type and never the server-managed ones', () => {
    for (const type of ITEM_TYPES) {
      const fields = getCrdtFields(type);
      expect(fields).toContain('name');
      for (const serverOnly of ['path', 'size', 'nativeCount', 'parent', 'type', 'workspace', 'excerpt']) {
        expect(fields).not.toContain(serverOnly);
      }
    }
  });

  it('tracks the document of a task list as one field, and no other type', () => {
    expect(getCrdtFields('tasks')).toContain('doc');
    expect(getCrdtFields('page')).not.toContain('doc');
    expect(getCrdtFields('whiteboard')).not.toContain('doc');
    // A base's document merges key by key, not as a field.
    expect(getCrdtFields('base')).not.toContain('doc');
    expect(docMergeOf('base')).toBe('keyed');
  });
});

describe('isContainerType / inDedicatedView', () => {
  it('knows which types hold other items', () => {
    expect(ITEM_TYPES.filter(isContainerType)).toEqual(['folder']);
  });

  it('knows the dedicated view of each type', () => {
    expect(inDedicatedView('page', 'pages')).toBe(true);
    expect(inDedicatedView('tasks', 'tasks')).toBe(true);
    expect(inDedicatedView('whiteboard', 'whiteboards')).toBe(true);
    expect(inDedicatedView('page', 'tasks')).toBe(false);
    expect(inDedicatedView('file', 'drive')).toBe(true);
  });
});

describe('docMergeOf', () => {
  it('merges pages by block, whiteboards by element and task lists whole; folders and files have no document', () => {
    expect(ITEM_TYPES.map((type) => [type, docMergeOf(type)])).toEqual(
      expect.arrayContaining([
        ['page', 'blocks'],
        ['whiteboard', 'elements'],
        ['tasks', 'whole'],
        ['folder', null],
        ['file', null],
      ]),
    );
  });

  it('has a document merge for exactly the native types', () => {
    for (const type of ITEM_TYPES) expect(docMergeOf(type) !== null, type).toBe(isNativeType(type));
  });
});

describe('the UI slots of every type', () => {
  const subject = { name: 'x', mime: '', id: 'i', index: '', nativeCount: 0, lazyCount: 0 };

  it('gives every type an icon, a thumbnail function, actions and canAccept', () => {
    for (const type of ITEM_TYPES) {
      const def = getTypeDef(type);
      expect(def.icon({ type, name: 'x', mime: '' }), type).toBeTruthy();
      expect(def.thumbnail({ thumbs: null }), type).toBeNull();
      expect(def.actions({ ...subject, type }, {}), type).toBeInstanceOf(Array);
      expect(typeof def.canAccept('page'), type).toBe('boolean');
    }
  });

  it('lets only folders hold items of any type, and a page take pages (a drop turns it into a page folder)', () => {
    for (const type of ITEM_TYPES) {
      for (const child of ITEM_TYPES) {
        const expected = isContainerType(type) || (type === 'page' && child === 'page');
        expect(getTypeDef(type).canAccept(child), `${type} <- ${child}`).toBe(expected);
      }
    }
  });

  it('picks the icon of a file from its family', () => {
    const pdf = getTypeDef('file').icon({ type: 'file', name: 'a.pdf', mime: '' });
    const image = getTypeDef('file').icon({ type: 'file', name: 'a.png', mime: '' });
    const other = getTypeDef('file').icon({ type: 'file', name: 'a.bin', mime: '' });
    expect(image).not.toBe(pdf);
    expect(other).not.toBe(image);
  });

  it('gives a file a thumbnail path from its medium size, else the nearest', () => {
    const thumbnail = getTypeDef('file').thumbnail;
    expect(thumbnail({ thumbs: { s: 'aa', m: 'bb', l: 'cc' } })).toBe('/api/blobs/bb?v=m');
    expect(thumbnail({ thumbs: { s: 'aa' } })).toBe('/api/blobs/aa?v=s');
    expect(thumbnail({ thumbs: { l: 'cc' } })).toBe('/api/blobs/cc?v=l');
    expect(thumbnail({ thumbs: {} })).toBeNull();
  });

  it('offers only Add subpage on a page, no manual conversion into a page folder', () => {
    const page = { ...subject, type: 'page' as const, id: 'pg' };
    expect(getTypeDef('page').actions(page, {}).map((a) => a.id)).toEqual(['add-subpage']);
  });

  it('offers to turn a page folder back into a page only when it holds just its index', () => {
    const actions = (over: Partial<typeof subject>) => getTypeDef('folder').actions({ ...subject, type: 'folder', ...over }, {}).map((a) => a.id);
    expect(actions({ index: 'idx', nativeCount: 1 })).toEqual(['add-subpage', 'demote']);
    expect(actions({ index: 'idx', nativeCount: 1, lazyCount: 1 })).toEqual(['add-subpage']);
    expect(actions({ index: 'idx', nativeCount: 3 })).toEqual(['add-subpage']);
    expect(actions({ index: '', nativeCount: 1 })).toEqual(['new-smart']);
  });
});

describe('withExtension', () => {
  it('appends the extension of a native type once, whatever the case', () => {
    expect(withExtension('Budget', 'page')).toBe('Budget.dpage');
    expect(withExtension('Budget.dpage', 'page')).toBe('Budget.dpage');
    expect(withExtension('Budget.DPAGE', 'page')).toBe('Budget.DPAGE');
    expect(withExtension('Plan', 'whiteboard')).toBe('Plan.dboard');
  });

  it('leaves folders and files alone', () => {
    expect(withExtension('Photos', 'folder')).toBe('Photos');
    expect(withExtension('a.pdf', 'file')).toBe('a.pdf');
  });
});
