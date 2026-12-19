/**
 * @file WhiteboardEmbed.tsx
 * @description The embed of a `.dboard` file inside a page: a 32 px row with an Edit toggle, and the board below it, view-only first (pan and zoom, no drawing, the page keeps the keyboard and the scroll wheel). Edit, or a double-click on the board, makes it editable in place with the compact toolbar (tools and style); Esc or Done leaves. The height is the person's to change (default 360 px). Excalidraw loads only when the board scrolls into view or Edit is chosen; until then the thumbnail stands in. The embed header with the name and Open is the item embed block's own.
 * Based on `docs/design/README.md` (Whiteboards)
 *
 * It edits the same document as the full view through the same sync path, so the board file changes as the embed does.
 * Used by: the embed slot of the `whiteboard` type (lazily loaded).
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Pencil } from '@/items/icons/lucide';
import { Resizable } from 're-resizable';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { useItemsStore } from '@/stores/itemsStore';

// Excalidraw is in this chunk only; it is fetched when the board is needed, not when the embed first renders.
const WhiteboardCanvas = lazy(() => import('./WhiteboardCanvas').then((m) => ({ default: m.WhiteboardCanvas })));

const DEFAULT_HEIGHT = 360;
const MIN_HEIGHT = 200;

/** Becomes true once the element has been near the viewport; it stays true. */
function useScrolledIntoView<T extends Element>() {
  const ref = useRef<T>(null);
  // Without IntersectionObserver (old engines, tests) the board loads straight away.
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    }, { rootMargin: '200px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);
  return { ref, seen };
}

export function WhiteboardEmbed({ itemId }: { itemId: string }) {
  const [editing, setEditing] = useState(false);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const { ref: frame, seen } = useScrolledIntoView<HTMLDivElement>();
  const board = useItemsStore((s) => s.byId[itemId]);
  const thumbnail = useThumbUrl(board ?? { type: 'whiteboard', thumbs: null });
  const showCanvas = seen || editing;

  // While the board is only being looked at, the wheel scrolls the page; zooming (Ctrl or pinch) still reaches the board.
  useEffect(() => {
    const el = frame.current;
    if (!el || editing) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
    };
    el.addEventListener('wheel', onWheel, { capture: true, passive: true });
    return () => el.removeEventListener('wheel', onWheel, { capture: true });
  }, [editing, frame, showCanvas]);

  // A press outside the embed (menus of its toolbar sit outside it in the DOM but belong to it) ends editing.
  useEffect(() => {
    if (!editing) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || root.current?.contains(target) || target.closest('[role="dialog"], [role="menu"], [data-floating-panel]')) return;
      setEditing(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [editing]);

  const leave = useCallback(() => {
    setEditing(false);
    // The keyboard goes back to the page: the toggle is the nearest stop in it.
    toggle.current?.focus();
  }, []);

  // Esc leaves edit mode. It is seen before Excalidraw handles it (capture), except where it belongs to something else:
  // a text being typed on the board, a field, or an open menu of the toolbar.
  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const target = event.target;
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement || document.querySelector('[data-floating-panel]')) return;
      if (target instanceof Node && !root.current?.contains(target) && target !== document.body) return;
      event.stopPropagation();
      leave();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [editing, leave]);

  return (
    <div ref={root} data-testid="whiteboard-embed" data-editing={editing}>
      <div className="flex h-8 items-center gap-2 border-b border-[var(--line)] px-3 text-[12.5px] text-[var(--ink-2)]">
        <span className="min-w-0 flex-1 truncate">{editing ? 'Editing. Esc to leave.' : 'View only. Double-click the board to edit.'}</span>
        <button
          ref={toggle}
          type="button"
          onClick={() => (editing ? leave() : setEditing(true))}
          aria-pressed={editing}
          data-testid="whiteboard-embed-edit"
          className={`flex h-6 items-center gap-1.5 rounded-full px-2.5 font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${
            editing ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink)] hover:bg-[var(--hover)]'
          }`}
        >
          <Pencil className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
          {editing ? 'Done' : 'Edit'}
        </button>
      </div>
      <Resizable
        size={{ width: '100%', height }}
        minHeight={MIN_HEIGHT}
        enable={{ bottom: true }}
        onResizeStop={(_event, _direction, element) => setHeight(element.offsetHeight)}
        handleComponent={{ bottom: <div aria-hidden="true" className="mx-auto mt-0.5 h-1 w-10 rounded-full bg-[var(--line-2)]" /> }}
        handleStyles={{ bottom: { height: 10, bottom: -5, cursor: 'row-resize' } }}
      >
        <div ref={frame} onDoubleClick={() => setEditing(true)} data-testid="whiteboard-embed-frame" className="relative h-full w-full overflow-hidden bg-[var(--paper)]">
          {showCanvas ? (
            <Suspense fallback={thumbnail ? <img src={thumbnail} alt="" className="h-full w-full object-contain" /> : null}>
              <WhiteboardCanvas itemId={itemId} readOnly={!editing} embedded />
            </Suspense>
          ) : thumbnail ? (
            <img src={thumbnail} alt="" className="h-full w-full object-contain" />
          ) : null}
        </div>
      </Resizable>
    </div>
  );
}
