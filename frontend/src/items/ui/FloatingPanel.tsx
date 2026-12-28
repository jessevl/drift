/**
 * @file FloatingPanel.tsx
 * @description A panel that floats at a point or below a button: the shell of the context menu, the row menu, the sort and view menus, the filter chips' lists, and the tag and color pickers. It closes on Escape and on a click outside, keeps itself inside the window, moves focus into itself and gives it back on close.
 * Based on planneer@a73f6b2:frontend/src/components/ui/PropertyPopover.tsx
 *
 * It focuses the control marked `data-autofocus` when it has one (the add menu's main action, so Enter runs it), else its first control. It grows from its trigger on its solid material without fading (`motion-pop-solid`): a fade from 0 showed the page through it while it played.
 * On a phone a menu can ask for `sheet`: the same panel docked to the bottom edge over a scrim, with a grab handle and an optional header (the item's name and meta line), so every menu is reachable by thumb and by screen reader. Dragging the handle or the header down puts the sheet away; a sheet with a text field takes `bottomInset` to ride above the on-screen keyboard.
 * `onEscape` (default `onClose`) lets a panel that saves on close cancel on Escape instead, such as the grid's date editor. The document listeners call the latest `onClose` and `onEscape`, not those of the render the panel opened in, so a panel that saves its state on close sees what was picked since.
 * Used by: every menu and picker of the item UI kit.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PanelAnchor } from './anchor';

const MARGIN = 8;

interface FloatingPanelProps {
  anchor: PanelAnchor;
  onClose: () => void;
  /** Called on Escape instead of `onClose`. */
  onEscape?: () => void;
  /** The accessible name of the panel. */
  label: string;
  children: ReactNode;
  className?: string;
  /** `menu` for a list of actions, `dialog` for a picker. */
  role?: 'menu' | 'dialog';
  /** Move focus into the panel when it opens (menus); a panel with a text field focuses that itself. */
  autoFocus?: boolean;
  /** Phone: dock to the bottom edge as a sheet instead of floating at the anchor. */
  sheet?: boolean;
  /** The sheet's heading (name and meta line of the item). */
  header?: ReactNode;
  /** Sheet: pixels to lift it by, for the on-screen keyboard. */
  bottomInset?: number;
}

/** What takes the focus when the panel opens: the control marked `data-autofocus` (a panel's main action), else the first control. */
function firstFocusable(el: HTMLElement): HTMLElement | null {
  return el.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ?? el.querySelector<HTMLElement>('button:not([disabled]), input, [tabindex="0"]');
}

/** How far the sheet must be dragged down before letting go closes it. */
const SWIPE_CLOSE_PX = 80;

/** Drag the sheet down by its top (the handle and the header); far enough closes it, less springs it back. */
function useSwipeDown(onClose: () => void) {
  const [offset, setOffset] = useState(0);
  const start = useRef<number | null>(null);
  return {
    offset,
    handlers: {
      onTouchStart: (event: TouchEvent) => {
        start.current = event.touches[0]?.clientY ?? null;
      },
      onTouchMove: (event: TouchEvent) => {
        const y = event.touches[0]?.clientY;
        if (start.current === null || y === undefined) return;
        setOffset(Math.max(0, y - start.current));
      },
      onTouchEnd: () => {
        if (offset > SWIPE_CLOSE_PX) onClose();
        else setOffset(0);
        start.current = null;
      },
    },
  };
}

export function FloatingPanel({ anchor, onClose, onEscape, label, children, className = '', role = 'dialog', autoFocus = true, sheet = false, header, bottomInset = 0 }: FloatingPanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const swipe = useSwipeDown(onClose);
  // The listeners below are added once per opening; they read the handlers through this ref so they never run a stale one.
  const handlers = useRef({ onClose, onEscape });
  useEffect(() => {
    handlers.current = { onClose, onEscape };
  });
  const [position, setPosition] = useState<{ left: number; top: number; bottom?: number } | null>(null);

  // Keep the panel inside the window: flip above the anchor and to its left when there is no room.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    let left = anchor.x;
    const top = anchor.y;
    if (anchor.rect && left + width > window.innerWidth - MARGIN) left = anchor.rect.right - width;
    else if (left + width > window.innerWidth - MARGIN) left = anchor.x - width;
    if (top + height > window.innerHeight - MARGIN) {
      // Above the anchor: pinned by its bottom edge, so a panel that shrinks (a search narrowing its list) stays at the button instead of floating off it.
      const edge = anchor.rect ? anchor.rect.top - 4 : anchor.y;
      setPosition({ left: Math.max(MARGIN, left), top: Math.max(MARGIN, edge - height), bottom: window.innerHeight - edge });
      return;
    }
    setPosition({ left: Math.max(MARGIN, left), top: Math.max(MARGIN, top) });
  }, [anchor]);

  // The panel is hidden until it has its position, and a hidden field cannot take focus: once it shows, a field that autofocus missed gets it.
  const placed = position !== null;
  useEffect(() => {
    const el = ref.current;
    if (!placed || !autoFocus || !el || el.contains(document.activeElement)) return;
    (firstFocusable(el) ?? el).focus({ preventScroll: true });
  }, [placed, autoFocus]);

  useEffect(() => {
    const previous = document.activeElement;
    const el = ref.current;
    if (autoFocus && el) {
      const first = firstFocusable(el);
      // Opened by touch, the panel itself takes the focus: a first row with a coral ring would look like a choice already made.
      const touch = window.matchMedia?.('(pointer: coarse)').matches === true && first?.tagName !== 'INPUT';
      if (touch) el.tabIndex = -1;
      (touch ? el : (first ?? el)).focus({ preventScroll: true });
    }

    const onMouseDown = (event: MouseEvent) => {
      // A press inside another panel (a menu opened from this one) is not a press outside.
      if (el && !el.contains(event.target as Node) && !(event.target as Element).closest('[data-floating-panel]')) handlers.current.onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        (handlers.current.onEscape ?? handlers.current.onClose)();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown, true);
      if (previous instanceof HTMLElement && document.contains(previous)) previous.focus({ preventScroll: true });
    };
    // The panel mounts once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (sheet) {
    return createPortal(
      <div data-floating-panel className="fixed inset-0 z-[300]">
        <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-[var(--scrim)]" />
        <div
          ref={ref}
          role={role}
          aria-modal="true"
          aria-label={label}
          data-testid="menu-sheet"
          style={{
            paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))',
            bottom: `calc(${bottomInset}px + 0.5rem)`,
            maxHeight: bottomInset > 0 ? `calc(100dvh - ${bottomInset}px - 1.5rem)` : undefined,
            transform: swipe.offset > 0 ? `translateY(${swipe.offset}px)` : undefined,
            transition: swipe.offset > 0 ? 'none' : undefined,
          }}
          className="sheet-up absolute inset-x-2 flex max-h-[85dvh] flex-col gap-3 overflow-y-auto overscroll-contain float-surface float-sheet rounded-[36px] px-[18px] pt-2.5 text-[var(--ink)]"
        >
          <div {...swipe.handlers} className="flex flex-shrink-0 flex-col gap-3" data-testid="sheet-grip">
            <span aria-hidden="true" className="h-[5px] w-10 flex-shrink-0 self-center rounded-full bg-[var(--line-2)]" />
            {header}
          </div>
          {children}
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      ref={ref}
      role={role}
      data-floating-panel
      aria-label={label}
      style={{ position: 'fixed', left: position?.left ?? anchor.x, ...(position?.bottom !== undefined ? { bottom: position.bottom } : { top: position?.top ?? anchor.y }), visibility: position ? 'visible' : 'hidden' }}
      className={`motion-pop-solid z-[300] min-w-[200px] max-w-[320px] origin-top-left float-surface text-[var(--ink)] ${role === 'menu' ? 'rounded-[var(--radius-track)] p-1.5' : 'rounded-[var(--radius-thumb)] p-1'} ${className}`}
    >
      {header}
      {children}
    </div>,
    document.body,
  );
}
