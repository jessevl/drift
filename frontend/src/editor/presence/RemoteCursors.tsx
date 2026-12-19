/**
 * @file RemoteCursors.tsx
 * @description Other people's carets and selections in the page editor. It publishes this person's selection through the presence layer (`usePresence(itemId)` with the selection as `state`) and draws each peer's as a colored caret with their name above it and a tinted selection behind the text. A person's color is one of the ten hues, picked from their user id like their avatar.
 *
 * The overlay sits inside the editor area and does not take pointer events. Positions are measured from the DOM (a Range over the block's text) whenever peers move, the document changes or the area resizes.
 * Used by: page-editor's PageSurface.
 */
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { hueChipStyle, hueVar } from '@frameer/lib/hues';
import { tagHue } from '@/items/tagColor';
import type { DocumentSource } from '@/editor/documentSource';
import { usePresence } from '@/sync/presence/usePresence';
import { cursorOfSelection, parseCursor, positionInBlock } from './cursorState';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Mark {
  key: string;
  name: string;
  user: string;
  caret: Box;
  selection: Box[];
}

const toBox = (rect: DOMRect, origin: DOMRect): Box => ({ left: rect.left - origin.left, top: rect.top - origin.top, width: rect.width, height: rect.height });

/** Where a peer's caret and selection are inside `area`, or null when their block is not on this device's page (yet). */
function markOf(area: HTMLElement, key: string, name: string, user: string, state: unknown): Mark | null {
  const cursor = parseCursor(state);
  if (!cursor) return null;
  const block = area.querySelector(`[data-yoopta-block-id="${CSS.escape(cursor.b)}"]`);
  if (!block) return null;
  const origin = area.getBoundingClientRect();
  const head = positionInBlock(block, cursor.h);
  const caretRange = document.createRange();
  caretRange.setStart(head.node, head.offset);
  caretRange.collapse(true);
  const rect = caretRange.getClientRects()[0];
  const blockBox = block.getBoundingClientRect();
  // An empty line reports no rectangle: the caret goes to the block's start.
  const caret: Box = rect && rect.height > 0 ? toBox(rect, origin) : { left: blockBox.left - origin.left, top: blockBox.top - origin.top, width: 0, height: 22 };
  const selection: Box[] = [];
  if (cursor.a !== cursor.h) {
    const anchor = positionInBlock(block, cursor.a);
    const range = document.createRange();
    const forward = cursor.a < cursor.h;
    range.setStart(forward ? anchor.node : head.node, forward ? anchor.offset : head.offset);
    range.setEnd(forward ? head.node : anchor.node, forward ? head.offset : anchor.offset);
    for (const part of range.getClientRects()) selection.push(toBox(part, origin));
  }
  return { key, name, user, caret, selection };
}

interface RemoteCursorsProps {
  itemId: string;
  /** The page's document, to measure again when it changes. Stable. */
  source: DocumentSource;
  areaRef: RefObject<HTMLDivElement | null>;
}

export function RemoteCursors({ itemId, source, areaRef }: RemoteCursorsProps) {
  const { peers, publish } = usePresence(itemId);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [layoutTick, setLayoutTick] = useState(0);

  // This person's selection, whenever it moves inside the editor (and cleared when it leaves).
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return undefined;
    let last = '';
    const send = () => {
      const cursor = cursorOfSelection(area, document.getSelection());
      const key = cursor ? `${cursor.b}:${cursor.a}:${cursor.h}` : '';
      if (key === last) return;
      last = key;
      publish({ state: cursor ? { ...cursor } : null });
    };
    document.addEventListener('selectionchange', send);
    return () => document.removeEventListener('selectionchange', send);
  }, [areaRef, publish]);

  // Text moves when the document changes or the area resizes; the marks are measured again then.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return undefined;
    const bump = () => setLayoutTick((tick) => tick + 1);
    const stop = source.subscribe(bump);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(bump);
    observer?.observe(area);
    return () => {
      stop();
      observer?.disconnect();
    };
  }, [source, areaRef]);

  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const next: Mark[] = [];
    for (const peer of peers.values()) {
      const mark = markOf(area, peer.key, peer.name, peer.user, peer.state);
      if (mark) next.push(mark);
    }
    setMarks(next);
  }, [peers, layoutTick, areaRef]);

  if (marks.length === 0) return null;
  return (
    <div aria-hidden="true" data-testid="remote-cursors" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {marks.map((mark) => {
        const hue = tagHue(mark.user);
        return (
          <div key={mark.key} data-testid="remote-cursor" data-user={mark.user}>
            {mark.selection.map((box, index) => (
              <span key={index} className="absolute rounded-[3px]" style={{ ...box, background: hueVar(hue, 'mark') }} />
            ))}
            <span className="absolute w-0.5 rounded-full" style={{ left: mark.caret.left, top: mark.caret.top, height: mark.caret.height, background: hueVar(hue, 'stroke') }}>
              <span
                className="absolute bottom-full left-0 mb-px whitespace-nowrap rounded-[6px_6px_6px_0] px-1.5 py-px text-[11px] font-semibold"
                style={{ ...hueChipStyle(hue), boxShadow: `inset 0 0 0 1px ${hueVar(hue, 'stroke')}` }}
              >
                {mark.name}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
