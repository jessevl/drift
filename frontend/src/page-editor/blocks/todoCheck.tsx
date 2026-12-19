/**
 * @file todoCheck.tsx
 * @description The to-do's box: a button labelled
 * "Mark as checked" / "Mark as unchecked" that toggles on mousedown, so the caret never leaves the text it is in. On a touch screen a
 * tap (the finger moves 10 px at most) toggles on touchend and cancels it: the browser then makes no click and no tap-to-focus, so
 * Android does not raise the keyboard again at the page's caret, and the mouse events it synthesises after the tap are ignored for
 * 700 ms. On touchstart the editable gives up its focus (Android re-shows the keyboard for an editable that still holds the focus
 * after the keyboard was put away with the back gesture); a touch that moves further is a scroll and toggles nothing.
 * Used by: blocks/lists.
 */
import { useEffect, useRef, type MouseEvent } from 'react';

/** How far (px) the finger may move between touchstart and touchend for a tap. */
const TAP_SLOP_PX = 10;
/** How long after a handled tap the browser's synthesised mouse events are ignored. */
const TOUCH_MOUSE_GUARD_MS = 700;

interface Props {
  checked: boolean;
  readOnly: boolean;
  onToggle: () => void;
}

export function TodoCheck({ checked, readOnly, onToggle }: Props) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const toggleRef = useRef(onToggle);
  const lastTouchToggle = useRef(0);

  useEffect(() => {
    toggleRef.current = onToggle;
  });

  // Native listeners: React listens to touch events passively, so its handlers could not cancel the touchend.
  useEffect(() => {
    const node = buttonRef.current;
    if (!node || readOnly) return;
    let start: { x: number; y: number } | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      start = touch ? { x: touch.clientX, y: touch.clientY } : null;
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.isContentEditable) active.blur();
      document.getSelection()?.removeAllRanges();
    };
    const onTouchEnd = (event: TouchEvent) => {
      const from = start;
      start = null;
      if (!from) return;
      const touch = event.changedTouches[0];
      if (touch && (Math.abs(touch.clientX - from.x) > TAP_SLOP_PX || Math.abs(touch.clientY - from.y) > TAP_SLOP_PX)) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      lastTouchToggle.current = Date.now();
      toggleRef.current();
    };
    const onTouchCancel = () => {
      start = null;
    };
    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchend', onTouchEnd, { passive: false });
    node.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [readOnly]);

  const onMouseDown = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnly || Date.now() - lastTouchToggle.current < TOUCH_MOUSE_GUARD_MS) return;
    onToggle();
  };

  return (
    <span contentEditable={false} className="en-check">
      <button ref={buttonRef} type="button" tabIndex={-1} onMouseDown={onMouseDown} aria-label={checked ? 'Mark as unchecked' : 'Mark as checked'} aria-pressed={checked} className="en-check-box">
        {checked ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 6L5 9L10 3" />
          </svg>
        ) : null}
      </button>
    </span>
  );
}
