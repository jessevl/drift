/**
 * @file siblingFiles.ts
 * @description Finds the files that relative paths point at, from the folder of an open file, and gives each a readable URL, so a Markdown page can show `![](photo.png)`, `![](img/photo.png)` or `![](../photo.png)`. The paths walk the folder tree, never leave the workspace, and match names ignoring case; files that are not there are left out.
 * Used by: MarkdownViewer.
 */
import { fetchChildren, fetchItem } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import { isFresh, useThumbTokenStore } from '@/stores/thumbTokenStore';
import { buildSource, loadFileContent } from '../useFileSource';
import type { RelativePath } from './markdownRender';

const MAX_PAGES = 5;

/** Waits for a blob's access token. */
function tokenOf(sha: string): Promise<string> {
  const store = useThumbTokenStore;
  const have = store.getState().tokens[sha];
  if (isFresh(have)) return Promise.resolve(have.token);
  return new Promise((resolve) => {
    const stop = store.subscribe((state) => {
      const entry = state.tokens[sha];
      if (isFresh(entry)) {
        stop();
        resolve(entry.token);
      }
    });
    store.getState().request(sha);
  });
}

/** Lists the children of a folder of one type, a few pages at most. */
async function childrenIn(parent: string, workspace: string, type: 'file' | 'folder'): Promise<Item[]> {
  const found: Item[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchChildren(parent === '' ? 'root' : parent, workspace, { types: [type], limit: 200, ...(cursor ? { cursor } : {}) });
    found.push(...result.items);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return found;
}

/** The folder a path's directories lead to, or null when a step is missing or climbs above the workspace root. */
async function folderOf(file: Pick<Item, 'parent' | 'workspace'>, path: RelativePath): Promise<string | null> {
  let id = file.parent;
  for (let i = 0; i < path.up; i++) {
    if (id === '') return null;
    const folder = await fetchItem(id);
    if (!folder) return null;
    id = folder.parent;
  }
  for (const name of path.segments.slice(0, -1)) {
    const next = (await childrenIn(id, file.workspace, 'folder')).find((f) => f.name.toLowerCase() === name.toLowerCase());
    if (!next) return null;
    id = next.id;
  }
  return id;
}

/** Source to URL for the relative paths that lead to a file from `file`'s folder. Lookups that fail leave their source out. */
export async function relativeUrls(file: Pick<Item, 'parent' | 'workspace'>, wanted: ReadonlyMap<string, RelativePath>): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const folders = new Map<string, Promise<Map<string, Item> | null>>(); // folder lookups shared by images of the same directory
  const filesOf = (path: RelativePath): Promise<Map<string, Item> | null> => {
    const key = `${path.up}|${path.segments.slice(0, -1).join('/').toLowerCase()}`;
    let pending = folders.get(key);
    if (!pending) {
      pending = folderOf(file, path).then(async (id) => (id === null ? null : new Map((await childrenIn(id, file.workspace, 'file')).map((f) => [f.name.toLowerCase(), f]))));
      folders.set(key, pending);
    }
    return pending;
  };
  await Promise.all(
    [...wanted].map(async ([src, path]) => {
      try {
        const match = (await filesOf(path))?.get((path.segments[path.segments.length - 1] ?? '').toLowerCase());
        if (!match) return;
        const content = await loadFileContent(match);
        const token = await tokenOf(content.sha);
        found.set(src, buildSource(content, token, match.thumbs).url);
      } catch {
        // The file cannot be read right now: its image stays blank.
      }
    }),
  );
  return found;
}
