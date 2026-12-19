/**
 * @file useColumns.ts
 * @description Joins a page's column layout (columnStore) to the page: loads the stored `__rowLayout` from the adapter's sidecar when
 * the page opens, and writes every change of the layout back into the sidecar (the key
 * goes when no block is left in a column) with the page saved when the change was the layout's own. Until the layout changes, the
 * sidecar keeps the stored key exactly as it came.
 * Used by: PageSurface.
 */
import { useEffect, useState, type RefObject } from 'react';
import type { Descendant, Editor } from 'slate';
import { extractRowLayout, injectRowLayout } from '@/editor/columns/rowLayout';
import { columnsOf, type ColumnStore } from './columnStore';

/**
 * `nodes`: the document the page opens with; `sidecar`: the page's stored keys that are not blocks, as the save reads them;
 * `changed`: has the page saved.
 */
export function useColumns(editor: Editor, nodes: readonly Descendant[], sidecar: RefObject<Record<string, unknown>>, changed: () => void): ColumnStore {
  const [store] = useState(() => {
    const made = columnsOf(editor);
    made.load(extractRowLayout(sidecar.current), nodes);
    return made;
  });
  useEffect(() => {
    store.bind((meta, save) => {
      sidecar.current = injectRowLayout(sidecar.current, meta);
      if (save) changed();
    });
    return () => store.bind(null);
  }, [store, sidecar, changed]);
  return store;
}
