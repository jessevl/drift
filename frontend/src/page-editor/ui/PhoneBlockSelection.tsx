/**
 * @file PhoneBlockSelection.tsx
 * @description Select blocks on a phone, on the page's block selection (blockSelection): it starts from the phone
 * bar's Aa panel ("Select blocks", with the caret's block) or a 500 ms long press on a block's part that is not text (a picture, a
 * divider, an embed, a card: useBlockLongPress and its rules; text keeps the system's long press). Starting drops
 * the caret and the keyboard (the page is blurred first, so the selection across the blocks is never drawn as the browser's own).
 * While it is on, a tap on a block (under 10 px of travel) selects from the first chosen block to it and never puts the caret
 * there; the bar (BlockSelectionBar) has the count, All, Copy (Drift's block clipboard: the blocks as HTML and plain text), the AI
 * pill (the panel's tiles for the chosen blocks) and X. A divider's block holds its 24 px of room above and below the rule, so a
 * finger beside the line still lands on it.
 * Used by: PageChrome (handhelds).
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { SelectionAiButton } from '@/editor/ai/menus/SelectionAiButton';
import { BlockSelectionBar } from '@/editor/plugins/editor-ui/BlockSelectionBar';
import { BLOCK_SELECTION_UI, copyRich } from '@/editor/plugins/editor-ui/blockSelectionCopy';
import { useBlockLongPress } from '@/editor/plugins/editor-ui/useBlockLongPress';
import { writeSelection } from '../text/clipboard/copy';
import { isBlockElement } from '../types';
import { pageOf } from './blockKeys';
import { runIds } from './blockOps';
import { blockSelectionOf } from './blockSelection';
import { phoneSelectionEnded, startPhoneSelection } from './phoneSelection';

/** Finger travel (px) above which a touch is a scroll, not a tap. */
const TAP_SLOP_PX = 10;

/** The id of the block element `element` is (or is in), when it is a block of this page. */
function blockIdIn(editor: Editor, element: Element | null): string | null {
  const page = pageOf(editor);
  const block = element?.closest<HTMLElement>('[data-yoopta-block-id]');
  return page && block && page.contains(block) ? (block.dataset.yooptaBlockId ?? null) : null;
}

/** The run's state as one value per state, for useSyncExternalStore: "from:to", or "" when off. */
function runKey(editor: Editor): string {
  const run = blockSelectionOf(editor).run();
  return run ? `${run.from}:${run.to}` : '';
}

export function PhoneBlockSelection({ editor, ai }: { editor: Editor; ai: AiPageHost }) {
  const store = blockSelectionOf(editor);
  const key = useSyncExternalStore(store.subscribe, () => runKey(editor));
  const on = key !== '';

  useEffect(() => {
    if (!on) phoneSelectionEnded(editor);
  }, [on, editor]);

  useBlockLongPress(!on && !ReactEditor.isReadOnly(editor as ReactEditor), (element) => {
    const id = blockIdIn(editor, element);
    if (id) startPhoneSelection(editor, id);
  });

  // A tap on a block extends the selection from its first block; the tap never reaches the page (no caret, no keyboard).
  useEffect(() => {
    if (!on) return undefined;
    let start: { x: number; y: number } | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      start = touch ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const onTouchEnd = (event: TouchEvent) => {
      const from = start;
      start = null;
      const touch = event.changedTouches[0];
      if (!from || (touch && (Math.abs(touch.clientX - from.x) > TAP_SLOP_PX || Math.abs(touch.clientY - from.y) > TAP_SLOP_PX))) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest(`[${BLOCK_SELECTION_UI}]`)) return;
      const id = blockIdIn(editor, target);
      const anchor = store.ends()?.anchor;
      if (!id || !anchor) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      store.select(anchor, id);
    };
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    return () => {
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchend', onTouchEnd, true);
    };
  }, [on, editor, store]);

  const selectAll = useCallback(() => {
    const first = editor.children[0];
    const last = editor.children[editor.children.length - 1];
    if (isBlockElement(first) && isBlockElement(last)) store.select(first.blockId, last.blockId);
  }, [editor, store]);

  const copy = useCallback(() => {
    const data = new Map<string, string>();
    if (!writeSelection(editor, { setData: (type, value) => void data.set(type, value) })) return Promise.resolve(false);
    return copyRich(data.get('text/html') ?? '', data.get('text/plain') ?? '');
  }, [editor]);

  const run = on ? store.run() : null;
  if (!run) return null;
  const ids = runIds(editor, run);
  return (
    <BlockSelectionBar
      count={ids.length}
      allSelected={run.from === 0 && run.to === editor.children.length - 1}
      onSelectAll={selectAll}
      onCopy={copy}
      onClear={() => store.clear()}
      ai={<SelectionAiButton host={ai} blockIds={ids} />}
    />
  );
}
