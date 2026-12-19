/**
 * @file PageChrome.tsx
 * @description The insert and move chrome of the page, around the editable: the slash menu (all devices), the move keys,
 * and on the desktop the "+" and grip beside each block with the block menu and drag and drop, whole-block selection (Escape, a
 * drag from the margin, Ctrl+A twice) with its keys and clipboard and the box a margin drag draws; on a phone the format bar
 * instead, and Select blocks with its bar (PhoneBlockSelection). The page's keys are read once
 * here, on the window in the capture phase, for events from this page's editable (the editor's selection first brought up to the
 * browser's for the keys that act on it: Enter, Backspace, Delete, Tab, the arrows): the block type's own at the caret first (a
 * table's arrows and row keys: `keys.keydown`), then the slash menu's, then the move keys,
 * then the block selection's; Escape at the caret is read in the bubble phase, after pickers that close on it.
 * Rendered inside the editor's Slate context, in the page's editor area (positioned), when the page is editable.
 * Used by: PageSurface.
 */
import { useEffect, useRef, type RefObject } from 'react';
import type { Editor } from 'slate';
import type { ReactEditor } from 'slate-react';
import { useIsTouch } from '@frameer/hooks/useMobileDetection';
import { useIsMobile } from '@frameer/shell/useShellMode';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { actsOnSelection } from '@/editor/setup/actsOnSelection';
import { readDomSelection } from '../text/clipboard/copy';
import { blockTypeKey } from '../commands';
import { BlockHandles } from './BlockHandles';
import { LinePlaceholder } from './LinePlaceholder';
import { blockClipboard, blockKey, escapeKey, moveKey, pageOf } from './blockKeys';
import { PhoneBar } from './PhoneBar';
import { PhoneBlockSelection } from './PhoneBlockSelection';
import { SlashMenu } from './SlashMenu';
import { slashKey } from './slashController';
import { useMarginSelect } from './useMarginSelect';
import './chrome.css';

interface Props {
  editor: Editor;
  /** The page's editor area (positioned): the handles are placed in it. */
  areaRef: RefObject<HTMLElement | null>;
  ai: AiPageHost;
}

export function PageChrome({ editor, areaRef, ai }: Props) {
  const isMobile = useIsMobile();
  const isTouch = useIsTouch();
  // The phone bar belongs to the phone shell with a touch-first pointer; every other layout gets the desktop chrome.
  const handheld = isMobile && isTouch;
  const openMenu = useRef<(() => void) | null>(null);
  const box = useMarginSelect(editor, !handheld);

  useEffect(() => {
    const fromPage = (event: Event) => {
      const page = pageOf(editor);
      const target = event.target;
      if (!page || !(target instanceof Node) || !page.contains(target)) return false;
      // A key or paste in an embed's own field, toolbar or board (inside a block's non-editable content) is the embed's:
      // the page's keys never select, move or remove blocks from there, and the focus stays in the embed.
      return !(target instanceof HTMLElement) || target === page || target.isContentEditable;
    };
    const take = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !fromPage(event)) return;
      // slate-react copies the browser's selection into the editor on a throttle: a Shift+Arrow just before an Enter was not in it yet,
      // and the Enter split a stretch one letter short. The keys that act on the selection read it fresh,
      // quietly: a redraw from here could undo the browser's own Shift+Arrow step.
      // Slate interop: the page's editor is a React editor; Drift does not augment Slate's editor type.
      if (actsOnSelection(event)) readDomSelection(editor as ReactEditor);
      if (blockTypeKey(editor, event) || slashKey(editor, event) || moveKey(editor, event) || (!handheld && blockKey(editor, event, () => openMenu.current?.()))) take(event);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (!handheld && fromPage(event) && escapeKey(editor, event)) event.preventDefault();
    };
    const onClipboard = (event: ClipboardEvent) => {
      if (!handheld && fromPage(event) && blockClipboard(editor, event)) take(event);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keydown', onEscape);
    window.addEventListener('cut', onClipboard, true);
    window.addEventListener('paste', onClipboard, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keydown', onEscape);
      window.removeEventListener('cut', onClipboard, true);
      window.removeEventListener('paste', onClipboard, true);
    };
  }, [editor, handheld]);

  return (
    <>
      <SlashMenu editor={editor} ai={ai} />
      <LinePlaceholder />
      {handheld ? (
        <>
          <PhoneBar editor={editor} ai={ai} />
          <PhoneBlockSelection editor={editor} ai={ai} />
        </>
      ) : (
        <>
          <BlockHandles editor={editor} areaRef={areaRef} openRef={openMenu} ai={ai} />
          {box ? (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed z-[60] rounded-[4px] border border-[var(--coral-line)] bg-[var(--coral-soft)]"
              style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            />
          ) : null}
        </>
      )}
    </>
  );
}
