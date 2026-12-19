/**
 * @file useInlineTagPicker.tsx
 * @description The inline `#tag` picker of the page editor: typing `#` at the start of a word opens a small list under the caret with the workspace's tags and, for text nobody has used, "Create"; arrows move, Enter or Tab adds the tag to the page (its tags are the item's tags) and removes the typed `#text`, Escape or a space closes it. The hook owns the state and the keys; the menu is rendered by the caller through `menu`.
 * Ported from planneer@a73f6b2:frontend/src/components/pages/PageEditor.tsx (refreshInlineTagPicker, commitInlineTag, the picker key handling)
 *
 * The tags are Drift's: the page's `tags` and every tag known in the workspace (`collectTags`), added through the same operation as the tag overlay.
 * The editor is reached through a caret source (editor/caretSource), so the page editor uses the same hook.
 * Used by: page-editor's text chrome.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Editor as SlateEditor, Range, Transforms } from 'slate';
import { Plus } from '@/items/icons/lucide';
import { collectTags } from '@/items/filters';
import { addTag } from '@/items/actions/operations';
import { TagBadge } from '@/items/ui/TagBadge';
import type { CaretSource } from '@/editor/caretSource';
import { useItemsStore } from '@/stores/itemsStore';
import { canCreateTag, findTagTrigger, normalizeTag, tagOptions } from './inlineTags';

interface PickerState {
  blockId: string;
  path: number[];
  startOffset: number;
  endOffset: number;
  query: string;
  top: number;
  left: number;
  highlighted: number;
}

interface Options {
  caret: CaretSource;
  itemId: string;
  areaRef: RefObject<HTMLElement | null>;
  readOnly: boolean;
}

export interface InlineTagPicker {
  /** The floating list, or null while no tag is being typed. */
  menu: ReactNode;
  /** Look at the caret again (after an edit or a selection change). */
  refresh: () => void;
  /** Handles a key while the list is open; true when it was used. */
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export function useInlineTagPicker({ caret, itemId, areaRef, readOnly }: Options): InlineTagPicker {
  const [state, setState] = useState<PickerState | null>(null);
  const byId = useItemsStore((s) => s.byId);
  const page = byId[itemId];
  const known = useMemo(() => collectTags(Object.values(byId)), [byId]);
  const onPage = useMemo(() => page?.tags ?? [], [page]);
  const frame = useRef<number | null>(null);

  const options = useMemo(() => (state ? tagOptions(known, onPage, state.query) : []), [known, onPage, state]);
  const creatable = useMemo(() => (state ? canCreateTag(known, onPage, state.query) : false), [known, onPage, state]);
  const total = options.length + (creatable ? 1 : 0);

  const close = useCallback(() => setState((before) => (before === null ? before : null)), []);

  /** The tag being typed right now, read from the editor (the state lags a frame behind the last key). */
  const readTrigger = useCallback(() => {
    const context = caret();
    const selection = context?.slate.selection;
    if (!context || !selection || !Range.isCollapsed(selection)) return null;
    const node = SlateEditor.node(context.slate, selection.anchor.path)[0] as { text?: string };
    if (typeof node.text !== 'string') return null;
    const trigger = findTagTrigger(node.text.slice(0, selection.anchor.offset));
    return trigger ? { context, selection, trigger } : null;
  }, [caret]);

  const measure = useCallback(() => {
    if (readOnly) return close();
    const found = readTrigger();
    if (!found) return close();
    const { context, selection, trigger } = found;
    const dom = window.getSelection();
    if (!trigger || !dom || dom.rangeCount === 0) return close();
    const range = dom.getRangeAt(0).cloneRange();
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    // A caret in an empty block has no rectangle yet; the next selection change measures it.
    if (rect.height === 0 && rect.width === 0 && rect.top === 0) return close();
    setState((before) => {
      const next: PickerState = {
        blockId: context.blockId,
        path: selection.anchor.path,
        startOffset: trigger.start,
        endOffset: selection.anchor.offset,
        query: trigger.query,
        top: rect.bottom + 10,
        left: Math.max(8, rect.left - 8),
        highlighted: before && before.query === trigger.query ? before.highlighted : 0,
      };
      const same =
        before !== null &&
        before.blockId === next.blockId &&
        before.startOffset === next.startOffset &&
        before.endOffset === next.endOffset &&
        before.query === next.query &&
        before.top === next.top &&
        before.left === next.left &&
        before.highlighted === next.highlighted &&
        before.path.join(',') === next.path.join(',');
      return same ? before : next;
    });
  }, [readOnly, close, readTrigger]);

  const refresh = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      measure();
    });
  }, [measure]);

  // The caret moves without an edit (arrows, a click): look again; leaving the editor closes the list.
  useEffect(() => {
    if (readOnly) return undefined;
    const area = areaRef.current;
    const onFocusOut = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !area?.contains(event.relatedTarget)) close();
    };
    document.addEventListener('selectionchange', refresh);
    window.addEventListener('resize', refresh);
    area?.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('selectionchange', refresh);
      window.removeEventListener('resize', refresh);
      area?.removeEventListener('focusout', onFocusOut);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [areaRef, readOnly, refresh, close]);

  const commit = useCallback(
    (raw: string | null) => {
      // Read the live text: a key typed in the last frame is not in the state yet.
      const found = readTrigger();
      const tag = normalizeTag(raw ?? found?.trigger.query ?? '');
      if (!state || !found || !tag || !page) return close();
      if (!onPage.some((existing) => existing.toLowerCase() === tag.toLowerCase())) void addTag([page], tag);
      // The typed `#text` is not part of the page's text: the tag lives in the page's tags.
      const slate = found.context.slate;
      const path = found.selection.anchor.path;
      Transforms.select(slate, { anchor: { path, offset: found.trigger.start }, focus: { path, offset: found.selection.anchor.offset } });
      Transforms.delete(slate);
      close();
    },
    [state, page, onPage, close, readTrigger],
  );

  const chosen = useCallback(
    (index: number) => {
      const tag = options[index];
      if (tag !== undefined) commit(tag);
      else if (creatable) commit(null);
    },
    [options, creatable, commit],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent): boolean => {
      if (!state) return false;
      const used = () => {
        event.preventDefault();
        event.stopPropagation();
        return true;
      };
      if (event.key === 'ArrowDown' && total > 0) {
        setState((before) => (before ? { ...before, highlighted: Math.min(before.highlighted + 1, total - 1) } : before));
        return used();
      }
      if (event.key === 'ArrowUp' && total > 0) {
        setState((before) => (before ? { ...before, highlighted: Math.max(before.highlighted - 1, 0) } : before));
        return used();
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && total > 0) {
        chosen(Math.min(state.highlighted, total - 1));
        return used();
      }
      if (event.key === 'Escape') {
        close();
        return used();
      }
      // A space ends the tag text; the key still goes on (`# ` makes a heading).
      if (event.key === ' ') close();
      return false;
    },
    [state, total, chosen, close],
  );

  const menu =
    state && !readOnly && total > 0
      ? createPortal(
          <div
            data-testid="inline-tag-picker"
            style={{ top: state.top, left: state.left }}
            className="fixed z-[9999] w-72 max-w-[calc(100vw-16px)] overflow-hidden rounded-[var(--radius-list)] border border-[var(--line-2)] bg-[var(--paper)] shadow-[var(--shadow-float)]"
          >
            <div className="border-b border-[var(--line)] px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Page tags</div>
            <div role="listbox" aria-label="Page tags" className="flex max-h-64 flex-wrap gap-1.5 overflow-y-auto p-2">
              {options.map((tag, index) => (
                <button
                  key={tag}
                  type="button"
                  role="option"
                  aria-selected={state.highlighted === index}
                  // Keep the caret in the page: a mouse down on the list must not take the focus.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    commit(tag);
                  }}
                  className={`rounded-full p-0.5 outline-none ${state.highlighted === index ? 'ring-2 ring-[var(--coral-line)]' : ''}`}
                >
                  <TagBadge tag={tag} className="!px-3 !py-1.5 !text-sm" />
                </button>
              ))}
              {creatable ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={state.highlighted === options.length}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    commit(null);
                  }}
                  className={`flex items-center gap-2 rounded-lg border border-dashed border-[var(--line-2)] px-2 py-1.5 outline-none ${state.highlighted === options.length ? 'bg-[var(--coral-soft)]' : 'hover:bg-[var(--hover)]'}`}
                >
                  <Plus className="h-3.5 w-3.5 text-[var(--ink-2)]" aria-hidden="true" />
                  <span className="text-xs text-[var(--ink-2)]">Create</span>
                  <TagBadge tag={normalizeTag(state.query)} />
                </button>
              ) : null}
            </div>
          </div>,
          document.body,
        )
      : null;

  return { menu, refresh, onKeyDown };
}
