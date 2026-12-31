/**
 * @file collect.ts
 * @description Turns what the user gave us into a list of files with their folder paths: a drop (files and whole folders through `webkitGetAsEntry`), a file input (`webkitRelativePath` for "Upload folder"), or a paste.
 *
 * A drop's entries must be read in the event handler itself, before the first `await`: the browser empties the
 * DataTransfer afterwards. `collectFromDrop` therefore takes the entries synchronously and walks them afterwards.
 * Junk files that file managers write into folders (.DS_Store, Thumbs.db, desktop.ini) are left out.
 * Used by: the upload host, the create menu.
 */

/** A file and the folder path it was picked in ('' for a plain file, "Photos/2024" for a file inside a dropped folder). */
export interface PickedFile {
  file: File;
  dir: string;
}

/** Everything a pick contains, including folders that hold no files. */
export interface Picked {
  files: PickedFile[];
  /** Every folder path of the pick ("Photos", "Photos/2024"), parents first. */
  dirs: string[];
  /** How many files and folders the browser could not read; absent when it could read all. */
  unreadable?: number;
}

const JUNK = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.localized']);

function isJunk(name: string): boolean {
  return JUNK.has(name.toLowerCase());
}

/** The subset of DataTransfer the collector reads (tests pass fakes). */
export interface DropSource {
  items?: ArrayLike<{ kind: string; webkitGetAsEntry?: () => FileSystemEntry | null }>;
  files?: ArrayLike<File>;
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

/** All entries of a directory: `readEntries` returns them in pieces (100 in Chrome) until it returns an empty list. */
async function listDirectory(entry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = entry.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await readEntries(reader);
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

/** Adds an entry and all it holds. One that cannot be read (no permission, gone meanwhile) is counted and the rest goes on. */
async function walk(entry: FileSystemEntry, dir: string, out: Picked): Promise<void> {
  try {
    if (entry.isFile) {
      if (isJunk(entry.name)) return;
      out.files.push({ file: await fileOf(entry as FileSystemFileEntry), dir });
      return;
    }
    if (!entry.isDirectory) return;
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    out.dirs.push(path);
    for (const child of await listDirectory(entry as FileSystemDirectoryEntry)) await walk(child, path, out);
  } catch {
    out.unreadable = (out.unreadable ?? 0) + 1;
  }
}

/**
 * Reads a drop. The entries are taken before any `await`, so call this directly from the drop handler.
 * Falls back to the plain file list when the browser has no entry API (folders then arrive as unreadable files and are skipped).
 */
export function collectFromDrop(source: DropSource): Promise<Picked> {
  const entries: FileSystemEntry[] = [];
  for (const item of Array.from(source.items ?? [])) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }
  const plain = Array.from(source.files ?? []);

  return (async () => {
    const out: Picked = { files: [], dirs: [] };
    if (entries.length === 0) {
      out.files = plain.filter((file) => !isJunk(file.name)).map((file) => ({ file, dir: '' }));
      return out;
    }
    for (const entry of entries) await walk(entry, '', out);
    return out;
  })();
}

/** Reads a file input: "Upload files" gives plain files, "Upload folder" gives files with `webkitRelativePath`. */
export function collectFromInput(list: ArrayLike<File>): Picked {
  const out: Picked = { files: [], dirs: [] };
  const seen = new Set<string>();
  for (const file of Array.from(list)) {
    if (isJunk(file.name)) continue;
    const parts = file.webkitRelativePath ? file.webkitRelativePath.split('/') : [];
    const dir = parts.slice(0, -1).join('/');
    out.files.push({ file, dir });
    // Parents first: "a", then "a/b".
    for (let i = 1; i <= parts.length - 1; i++) {
      const path = parts.slice(0, i).join('/');
      if (!seen.has(path)) {
        seen.add(path);
        out.dirs.push(path);
      }
    }
  }
  return out;
}

/** Reads files pasted from the clipboard (screenshots arrive as "image.png"). */
export function collectFromPaste(files: ArrayLike<File>): Picked {
  return { files: Array.from(files).map((file) => ({ file, dir: '' })), dirs: [] };
}
