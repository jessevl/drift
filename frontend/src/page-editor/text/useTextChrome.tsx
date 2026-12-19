/**
 * @file useTextChrome.tsx
 * @description Everything around the page's text that is not the editor itself: the desktop format bar
 * over a selection (FormatBar), the link field (Cmd/Ctrl+K, the bar's Link, a link card's Edit), links that open with a plain click
 * (an item's page, a task in its list) or in a new tab with Cmd/Ctrl+click, the link card on hover or tap (Open, Copy link, and
 * Edit and Remove where the page can be changed), the `#` tag list (plugins/editor-ui/useInlineTagPicker), the `@` and `[[` link
 * picker (useMentions), the keys of the text (textKeys: Ctrl+Home/End and with Shift to select to the page's edge) and every paste (withText). The
 * page surface puts `onKeyDownCapture`, `onClick` and `onPasteCapture` on the page's area and `chrome` inside the editor.
 * Used by: PageSurface.
 */
import { useCallback, useEffect, useMemo, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { useNavigate } from '@tanstack/react-router';
import { useIsTouch } from '@frameer/hooks/useMobileDetection';
import { useIsMobile } from '@frameer/shell/useShellMode';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { useInlineTagPicker } from '@/editor/plugins/editor-ui/useInlineTagPicker';
import { useLinkCard } from '@/editor/plugins/editor-ui/useLinkCard';
import { itemIdOfInlineUrl } from '@/editor/setup/inlineLink';
import { edgeKey } from '@/editor/setup/edgeKey';
import { hrefOf } from '@/items/hrefs';
import { useItemsStore } from '@/stores/itemsStore';
import { useTasksStore } from '@/stores/tasksStore';
import { openTaskInPanel } from '@/stores/taskUiStore';
import type { ContentElement } from '../types';
import { syncSelection } from './clipboard/copy';
import { FormatBar } from './FormatBar';
import { LinkEditor } from './LinkEditor';
import { activeLink, linkEditAt, unwrapLink, urlOf, type LinkEdit } from './links';
import { jumpToEdge, selectEdgeKey, selectToEdge, slateCaretSource } from './textKeys';
import { useMentions } from './useMentions';
import { setTextHost } from './withText';

interface Options {
  editor: Editor & ReactEditor;
  itemId: string;
  areaRef: RefObject<HTMLElement | null>;
  readOnly: boolean;
  aiHost: AiPageHost;
}

export interface TextChrome {
  chrome: ReactNode;
  onKeyDownCapture: (event: KeyboardEvent) => void;
  onClick: (event: MouseEvent) => void;
  onPasteCapture: (event: ClipboardEvent) => void;
}

/** The Slate path of a link drawn as this anchor, if it is one of the page's. */
function linkPathOf(editor: Editor & ReactEditor, anchor: HTMLAnchorElement): number[] | null {
  try {
    return ReactEditor.findPath(editor, ReactEditor.toSlateNode(editor, anchor));
  } catch {
    return null;
  }
}

export function useTextChrome({ editor, itemId, areaRef, readOnly, aiHost }: Options): TextChrome {
  const isMobile = useIsMobile();
  const isTouch = useIsTouch();
  // The phone has its own bar; every desktop layout (tablets included) gets the format bar over a selection.
  const handheld = isMobile && isTouch;
  const caret = useMemo(() => slateCaretSource(editor), [editor]);
  const tags = useInlineTagPicker({ caret, itemId, areaRef, readOnly });
  const mentions = useMentions({ editor, itemId, areaRef, readOnly, phone: isMobile });
  const [linkEdit, setLinkEdit] = useState<LinkEdit | null>(null);

  useEffect(() => {
    setTextHost(editor, mentions.host);
    return () => setTextHost(editor, null);
  }, [editor, mentions.host]);

  /** The link field for the selection: the link it is in, or the selected text (at a caret, the address goes in as its own text). */
  const editSelection = useCallback(() => {
    const { selection } = editor;
    if (readOnly || !selection) return;
    const link = activeLink(editor);
    setLinkEdit(link ? linkEditAt(editor, Editor.range(editor, link[1]), urlOf(link[0]), link[1]) : linkEditAt(editor, selection, '', null));
  }, [editor, readOnly]);

  const editAnchor = useCallback(
    (anchor: HTMLAnchorElement) => {
      const path = linkPathOf(editor, anchor);
      if (!path) return;
      setLinkEdit(linkEditAt(editor, Editor.range(editor, path), urlOf(ReactEditor.toSlateNode(editor, anchor) as ContentElement), path));
    },
    [editor],
  );

  const removeAnchor = useCallback(
    (anchor: HTMLAnchorElement) => {
      const path = linkPathOf(editor, anchor);
      if (path) unwrapLink(editor, path);
    },
    [editor],
  );

  // An inline link to an item opens with a plain click (as in Notion and Craft); a task opens in its list's side panel.
  const navigate = useNavigate();
  const follow = useCallback(
    (anchor: HTMLAnchorElement): boolean => {
      const id = itemIdOfInlineUrl(anchor.getAttribute('href') ?? '');
      const target = id ? useItemsStore.getState().byId[id] : undefined;
      const task = id && !target ? useTasksStore.getState().tasksById[id] : undefined;
      if (target) void navigate({ to: hrefOf(target) });
      else if (task) {
        const list = useItemsStore.getState().byId[task.list];
        void navigate({ to: list ? hrefOf(list) : '/tasks/inbox' }).then(() => openTaskInPanel(task.id));
      } else return false;
      return true;
    },
    [navigate],
  );

  const card = useLinkCard({ areaRef, follow, edit: readOnly ? undefined : editAnchor, remove: readOnly ? undefined : removeAnchor });

  // A click that ends a text selection never opens a link; Cmd/Ctrl+click opens an item's link in a new tab.
  const onClick = useCallback(
    (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!anchor || event.defaultPrevented || event.button !== 0) return;
      const selection = window.getSelection();
      if (!readOnly && selection && !selection.isCollapsed) return;
      const id = itemIdOfInlineUrl(anchor.getAttribute('href') ?? '');
      const target = id ? useItemsStore.getState().byId[id] : undefined;
      if ((event.metaKey || event.ctrlKey) && target) {
        event.preventDefault();
        window.open(hrefOf(target), '_blank', 'noopener');
      } else if (follow(anchor)) event.preventDefault();
    },
    [follow, readOnly],
  );

  const onKeyDownCapture = useCallback(
    (event: KeyboardEvent) => {
      if (readOnly || event.nativeEvent.isComposing) return;
      if (tags.onKeyDown(event) || mentions.onKeyDown(event)) return;
      const mod = (event.metaKey || event.ctrlKey) && !event.altKey;
      const take = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      const key = event.key.toLowerCase();
      if (mod && !event.shiftKey && key === 'k') {
        take();
        editSelection();
        return;
      }
      const edge = edgeKey(event);
      if (edge && jumpToEdge(editor, edge)) take();
      const selectEdge = selectEdgeKey(event);
      if (selectEdge && selectToEdge(editor, selectEdge)) take();
    },
    [readOnly, tags, mentions, editor, editSelection],
  );

  // Every paste goes through the editor's `insertData` (withText), taken in the capture phase before Slate's own handler: Slate
  // takes only a plain-text paste from the paste event (with the selection it last read, which lags quick Shift+arrows) and the
  // rest from `insertFromPaste`, which a paste event sent by a script (or a paste held behind other work) never brings.
  const onPasteCapture = useCallback(
    (event: ClipboardEvent) => {
      if (readOnly || event.defaultPrevented || !ReactEditor.hasEditableTarget(editor, event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      syncSelection(editor);
      editor.insertData(event.clipboardData);
    },
    [editor, readOnly],
  );

  const chrome = (
    <>
      {!readOnly && !handheld ? <FormatBar aiHost={aiHost} onLink={editSelection} hidden={linkEdit !== null} /> : null}
      {linkEdit ? <LinkEditor editor={editor} edit={linkEdit} onClose={() => setLinkEdit(null)} /> : null}
      {tags.menu}
      {card}
      {mentions.node}
    </>
  );

  return { chrome, onKeyDownCapture, onClick, onPasteCapture };
}
