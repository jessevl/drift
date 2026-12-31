/**
 * @file collect.test.ts
 * @description Tests reading a pick: a dropped folder tree (entries, read in pieces), loose dropped files, a folder chosen in a file input, pasted files, and the junk files file managers add.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { collectFromDrop, collectFromInput, collectFromPaste, type DropSource } from './collect';

const file = (name: string, content = 'x') => new File([content], name);

function fileEntry(name: string): FileSystemEntry {
  const f = file(name);
  return { isFile: true, isDirectory: false, name, file: (ok: (f: File) => void) => ok(f) } as unknown as FileSystemEntry;
}

/** A directory whose entries come out two at a time, like Chrome's reader hands out 100. */
function dirEntry(name: string, children: FileSystemEntry[]): FileSystemEntry {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let at = 0;
      return {
        readEntries: (ok: (entries: FileSystemEntry[]) => void) => {
          const batch = children.slice(at, at + 2);
          at += 2;
          ok(batch);
        },
      };
    },
  } as unknown as FileSystemEntry;
}

const dropOf = (...entries: Array<FileSystemEntry | null>): DropSource => ({
  items: entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })),
  files: [],
});

describe('collectFromDrop', () => {
  it('walks a dropped folder with its subfolders, reading every piece of a long directory', async () => {
    const tree = dirEntry('Photos', [
      fileEntry('a.jpg'),
      fileEntry('b.jpg'),
      fileEntry('c.jpg'),
      dirEntry('2024', [fileEntry('d.jpg'), dirEntry('Trip', [fileEntry('e.jpg')])]),
    ]);
    const picked = await collectFromDrop(dropOf(tree));

    expect(picked.files.map((f) => `${f.dir}/${f.file.name}`).sort()).toEqual([
      'Photos/2024/Trip/e.jpg',
      'Photos/2024/d.jpg',
      'Photos/a.jpg',
      'Photos/b.jpg',
      'Photos/c.jpg',
    ]);
    expect(picked.dirs).toEqual(['Photos', 'Photos/2024', 'Photos/2024/Trip']);
  });

  it('keeps empty folders and loose files together', async () => {
    const picked = await collectFromDrop(dropOf(fileEntry('notes.txt'), dirEntry('Empty', [])));
    expect(picked.files.map((f) => [f.dir, f.file.name])).toEqual([['', 'notes.txt']]);
    expect(picked.dirs).toEqual(['Empty']);
  });

  it('leaves out .DS_Store and Thumbs.db', async () => {
    const picked = await collectFromDrop(dropOf(dirEntry('Stuff', [fileEntry('.DS_Store'), fileEntry('real.txt'), fileEntry('Thumbs.db')])));
    expect(picked.files.map((f) => f.file.name)).toEqual(['real.txt']);
  });

  it('takes the entries before the first await, because the browser empties the transfer after the event', () => {
    let reads = 0;
    const source: DropSource = {
      items: [{ kind: 'file', webkitGetAsEntry: () => (reads++, fileEntry('a.txt')) }],
    };
    void collectFromDrop(source);
    expect(reads).toBe(1);
  });

  it('falls back to the plain file list without the entry API', async () => {
    const picked = await collectFromDrop({ items: [{ kind: 'file' }], files: [file('a.txt'), file('.DS_Store')] });
    expect(picked.files.map((f) => f.file.name)).toEqual(['a.txt']);
  });

  it('leaves out what it cannot read, says how much that was, and takes the rest', async () => {
    const good = { isFile: true, isDirectory: false, name: 'good.txt', file: (done: (f: File) => void) => done(file('good.txt')) };
    const bad = { isFile: true, isDirectory: false, name: 'bad.txt', file: (_done: unknown, fail: (e: Error) => void) => fail(new Error('NotReadableError')) };
    const picked = await collectFromDrop({ items: [bad, good].map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry as unknown as FileSystemEntry })), files: [] });
    expect(picked.files.map((f) => f.file.name)).toEqual(['good.txt']);
    expect(picked.unreadable).toBe(1);
  });

  it('ignores dropped text', async () => {
    const picked = await collectFromDrop({ items: [{ kind: 'string' }], files: [] });
    expect(picked).toEqual({ files: [], dirs: [] });
  });
});

describe('collectFromInput', () => {
  it('reads relative paths of a chosen folder and lists each parent folder once, parents first', () => {
    const withPath = (name: string, path: string) => {
      const f = file(name);
      Object.defineProperty(f, 'webkitRelativePath', { value: path });
      return f;
    };
    const picked = collectFromInput([withPath('a.txt', 'Docs/a.txt'), withPath('b.txt', 'Docs/Sub/b.txt'), withPath('c.txt', 'Docs/Sub/c.txt')]);
    expect(picked.files.map((f) => f.dir)).toEqual(['Docs', 'Docs/Sub', 'Docs/Sub']);
    expect(picked.dirs).toEqual(['Docs', 'Docs/Sub']);
  });

  it('takes plain files as they are', () => {
    expect(collectFromInput([file('a.txt')])).toEqual({ files: [{ file: expect.any(File), dir: '' }], dirs: [] });
  });
});

describe('collectFromPaste', () => {
  it('puts pasted files in the open folder', () => {
    expect(collectFromPaste([file('image.png')]).files).toHaveLength(1);
  });
});
