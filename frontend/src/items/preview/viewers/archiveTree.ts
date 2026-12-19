/**
 * @file archiveTree.ts
 * @description Turns the flat entry list of a zip into the rows of a tree: folders first, then files, each sorted by name, with only the children of expanded folders listed. Folders the archive does not list on their own (a zip may hold just `a/b/c.txt`) are made up from the paths.
 * Used by: ArchiveViewer.
 */
import type { ArchiveEntry } from '@/api/previewApi';

export interface TreeRow {
  /** The full path, which identifies the row. */
  path: string;
  name: string;
  depth: number;
  dir: boolean;
  /** Bytes for a file; for a folder, the total of the files below it. */
  size: number;
  /** Direct children of a folder. */
  children: number;
}

interface Node {
  path: string;
  name: string;
  dir: boolean;
  size: number;
  children: Map<string, Node>;
}

function newNode(path: string, name: string, dir: boolean): Node {
  return { path, name, dir, size: 0, children: new Map() };
}

function build(entries: readonly ArchiveEntry[]): Node {
  const root = newNode('', '', true);
  for (const entry of entries) {
    const parts = entry.path.split('/').filter((part) => part !== '');
    let node = root;
    parts.forEach((part, index) => {
      const last = index === parts.length - 1;
      const path = parts.slice(0, index + 1).join('/');
      let child = node.children.get(part);
      if (!child) {
        child = newNode(path, part, !last || entry.dir);
        node.children.set(part, child);
      }
      if (last && !entry.dir) child.size = entry.size;
      node = child;
    });
  }
  const total = (node: Node): number => {
    if (!node.dir) return node.size;
    node.size = [...node.children.values()].reduce((sum, child) => sum + total(child), 0);
    return node.size;
  };
  total(root);
  return root;
}

/** The visible rows: `expanded` holds the paths of the open folders. */
export function treeRows(entries: readonly ArchiveEntry[], expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (node: Node, depth: number) => {
    const ordered = [...node.children.values()].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
    for (const child of ordered) {
      rows.push({ path: child.path, name: child.name, depth, dir: child.dir, size: child.size, children: child.children.size });
      if (child.dir && expanded.has(child.path)) walk(child, depth + 1);
    }
  };
  walk(build(entries), 0);
  return rows;
}

const IMAGE_ENTRIES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
const TEXT_ENTRIES = new Set(['txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'yml', 'yaml', 'toml', 'ini', 'log', 'go', 'py', 'rs', 'java', 'c', 'h', 'cpp', 'sh', 'sql', 'rb', 'php', 'tex']);
/** The most an entry may weigh to be previewed inside the archive viewer (the server's limit). */
export const MAX_ENTRY_PREVIEW_BYTES = 80 << 20;

/** What the archive viewer can show of an entry inside the archive: a picture, text, or nothing (a download only). */
export function entryPreviewKind(path: string, size: number): 'image' | 'text' | null {
  if (size > MAX_ENTRY_PREVIEW_BYTES) return null;
  const dot = path.lastIndexOf('.');
  const ext = dot > path.lastIndexOf('/') ? path.slice(dot + 1).toLowerCase() : '';
  if (IMAGE_ENTRIES.has(ext)) return 'image';
  return TEXT_ENTRIES.has(ext) ? 'text' : null;
}
