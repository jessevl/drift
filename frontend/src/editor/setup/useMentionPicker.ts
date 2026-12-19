/**
 * @file useMentionPicker.ts
 * @description The `@` and `[[` link picker as Notion and Obsidian do it: the typed characters stay in the page, the list under the caret filters by what follows them as you type (spaces included, so `@Home network` finds "Home network"), arrows move, Enter picks (the typed text is replaced by the link), Escape closes and leaves the text as typed, and Backspace past the `@`, two spaces in a row, or a whole word typed without any match (the person was writing, not linking) close it. The hook reads the caret in the text, so the keys never leave the editor (no field has to win the focus from it); the list itself is the item picker in its driven mode.
 * The editor is reached through a caret source (editor/caretSource), so the page editor uses the same hook.
 * Used by: page-editor's text chrome. A phone keeps the modal picker with its own field.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { Editor as SlateEditor, Range, Transforms } from 'slate';
import type { CaretSource } from '@/editor/caretSource';
import { caretAnchor } from './caretAnchor';
import type { InlineAnchor } from './inlineLink';
import { findMentionTrigger, givesUp, type MentionTrigger } from './mentionTrigger';
import type { PanelAnchor } from '@/items/ui/anchor';

/** How long after the `@` is typed the list may still open (the key is handled before its character is in the text). */
const ARM_MS = 400;

export interface OpenMention {
  query: string;
  anchor: PanelAnchor | undefined;
  /** On a line that holds nothing else the link replaces the line (a card); otherwise it goes in as text where the `@` was. */
  target: { replaceBlockId?: string; inline?: InlineAnchor };
}

/** The keys the open list answers to: the picker sets this while it is mounted. */
export type MentionKeys = (event: Pick<KeyboardEvent, 'key' | 'preventDefault'>) => boolean;

export interface MentionPicker {
  open: OpenMention | null;
  /** The open list registers the handler of its keys here (and removes it when it closes). */
  registerKeys: (handler: MentionKeys | null) => void;
  /** Called when an `@` (or the second `[`) is typed: the list opens once the character is in the text. */
  arm: () => void;
  /** Removes the typed `@text` (before a pick puts the link there). */
  takeTyped: () => void;
  close: () => void;
  /** The open list says how many rows match `query` once its search has settled; a whole word without a match closes it. */
  report: (query: string, count: number) => void;
  /** Handles a key while the list is open; true when used. */
  onKeyDown: (event: ReactKeyboardEvent) => boolean;
}

interface Options {
  caret: CaretSource;
  areaRef: RefObject<HTMLElement | null>;
  enabled: boolean;
}

export function useMentionPicker({ caret, areaRef, enabled }: Options): MentionPicker {
  const [open, setOpen] = useState<OpenMention | null>(null);
  const openRef = useRef(false);
  const armed = useRef(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frame = useRef<number | null>(null);
  const keysRef = useRef<MentionKeys | null>(null);
  // The last query that matched anything, since the list opened.
  const matchedRef = useRef('');

  const read = useCallback(() => {
    const context = caret();
    const selection = context?.slate.selection;
    if (!context || !selection || !Range.isCollapsed(selection)) return null;
    const node = SlateEditor.node(context.slate, selection.anchor.path)[0] as { text?: string };
    if (typeof node.text !== 'string') return null;
    const trigger = findMentionTrigger(node.text.slice(0, selection.anchor.offset));
    return trigger ? { context, selection, trigger, text: node.text } : null;
  }, [caret]);

  const close = useCallback(() => {
    armed.current = false;
    openRef.current = false;
    setOpen((before) => (before === null ? before : null));
  }, []);

  const measure = useCallback(() => {
    if (!enabled) return close();
    if (!armed.current && !openRef.current) return;
    const found = read();
    if (!found) {
      // Armed but the character is not in the text yet: wait for the next look; an open list whose `@` is gone closes.
      if (openRef.current) close();
      return;
    }
    armed.current = false;
    const { context, selection, trigger, text } = found;
    const path = selection.anchor.path;
    const wholeLine = context.blockType === 'Paragraph' && trigger.start === 0 && text === SlateEditor.string(context.slate, context.blockPath);
    const target = wholeLine ? { replaceBlockId: context.blockId } : { inline: { blockId: context.blockId, point: { path, offset: trigger.start } } };
    if (!openRef.current) matchedRef.current = '';
    openRef.current = true;
    setOpen((before) => {
      if (before && before.query === trigger.query && before.target.inline?.point.offset === trigger.start) return before;
      return { query: trigger.query, anchor: before?.anchor ?? caretAnchor(), target };
    });
  }, [enabled, read, close]);

  const refresh = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      measure();
    });
  }, [measure]);

  // Every edit and every caret move is a look at the text: the list follows what is typed, and closes when the `@` is deleted or left behind.
  useEffect(() => {
    const area = areaRef.current;
    document.addEventListener('selectionchange', refresh);
    area?.addEventListener('input', refresh, true);
    area?.addEventListener('keyup', refresh, true);
    return () => {
      document.removeEventListener('selectionchange', refresh);
      area?.removeEventListener('input', refresh, true);
      area?.removeEventListener('keyup', refresh, true);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (armTimer.current !== null) clearTimeout(armTimer.current);
    };
  }, [areaRef, refresh]);

  const arm = useCallback(() => {
    if (!enabled) return;
    armed.current = true;
    if (armTimer.current !== null) clearTimeout(armTimer.current);
    armTimer.current = setTimeout(() => {
      armed.current = false;
    }, ARM_MS);
    refresh();
  }, [enabled, refresh]);

  const takeTyped = useCallback(() => {
    const found = read();
    if (!found) return;
    const { context, selection, trigger }: { context: NonNullable<ReturnType<CaretSource>>; selection: Range; trigger: MentionTrigger } = found;
    const path = selection.anchor.path;
    Transforms.select(context.slate, { anchor: { path, offset: trigger.start }, focus: { path, offset: selection.anchor.offset } });
    Transforms.delete(context.slate);
  }, [read]);

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent): boolean => {
      if (!openRef.current) return false;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        return true;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
        if (event.shiftKey || event.nativeEvent.isComposing) return false;
        const used = keysRef.current?.({ key: event.key, preventDefault: () => event.preventDefault() }) ?? false;
        if (used) event.stopPropagation();
        return used;
      }
      return false;
    },
    [close],
  );

  const report = useCallback(
    (query: string, count: number) => {
      if (!openRef.current) return;
      if (count > 0) matchedRef.current = query;
      else if (givesUp(query, matchedRef.current)) close();
    },
    [close],
  );

  const registerKeys = useCallback((handler: MentionKeys | null) => {
    keysRef.current = handler;
  }, []);

  return { open, registerKeys, arm, takeTyped, close, report, onKeyDown };
}
