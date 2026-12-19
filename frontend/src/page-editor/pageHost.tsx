/**
 * @file pageHost.tsx
 * @description The page a editor sits on, as block types see it: the page's item id (an embed leaves the page itself out
 * of its picker; a new whiteboard goes beside the page) and a layer that shows what a block type opens over the page (an item
 * picker, a dialog), so a slash entry's `run` or a block's view can open one without the kernel knowing it. The layer is mounted
 * inside the editor (PageSurface); an editor without one (the lab) has no host, and block types fall back to what needs none.
 * Used by: PageSurface (the layer), the block types that open pickers (blocks/embed, blocks/image, blocks/links).
 */
/* eslint-disable react-refresh/only-export-components -- the host's layer and its lookup belong together (hot reload falls back to a full reload) */
import { useEffect, useState, type ReactNode } from 'react';
import type { Editor } from 'slate';
import { useSlateStatic } from 'slate-react';

/** What a block type may ask of the page. */
export interface PageHost {
  /** The page's item id. */
  pageId: string;
  /** Shows `render(close)` over the page until `close` is called. Only one shows at a time; opening another replaces it. */
  open: (render: (close: () => void) => ReactNode) => void;
}

const hosts = new WeakMap<Editor, PageHost>();

/** The page host of an editor, when it is on a page. */
export function pageHostOf(editor: Editor): PageHost | undefined {
  return hosts.get(editor);
}

/** The page's layer for what block types open: rendered inside the editor's Slate context. */
export function PageHostLayer({ pageId }: { pageId: string }) {
  const editor = useSlateStatic();
  const [shown, setShown] = useState<{ render: (close: () => void) => ReactNode } | null>(null);

  useEffect(() => {
    hosts.set(editor, { pageId, open: (render) => setShown({ render }) });
    return () => void hosts.delete(editor);
  }, [editor, pageId]);

  return shown ? <>{shown.render(() => setShown(null))}</> : null;
}
