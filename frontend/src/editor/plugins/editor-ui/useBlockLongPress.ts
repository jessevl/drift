/**
 * @file useBlockLongPress.ts
 * @description A long press on a page block's part that is not text, on a touch screen: a picture, a divider, an embed or a card (Slate's void parts), or the
 * block's own margin outside its text. Text keeps the system's long press (word selection, the magnifier), and links, buttons and fields keep theirs.
 * The press counts after 500 ms of holding still; moving more than 10 px (a scroll), a second finger, a scroll or a native selection cancels it. The
 * click of the lifted finger (a picture's Quick Look) and the system's menu after it are swallowed. Starts Select blocks on a phone.
 * Used by: page-editor's PhoneBlockSelection.
 */
import { useEffect, useRef } from 'react';

/** How long a press lasts before it counts. */
const LONG_PRESS_MS = 500;
/** Finger travel (px) above which a press is a scroll. */
const SLOP_PX = 10;
const BLOCK_SELECTOR = '[data-yoopta-block-id]';

/** The block a long press may select, or null where the system or a control owns the press. */
export function longPressBlock(target: Element): Element | null {
  const block = target.closest(BLOCK_SELECTOR);
  if (!block) return null;
  if (target.closest('a[href], button, input, textarea, select, [role="button"], [role="link"]')) return null;
  if (target.closest('[data-slate-editor]') && !target.closest('[data-slate-void="true"]')) return null;
  return block;
}

/** Calls `onLongPress` with the block element while `enabled`. */
export function useBlockLongPress(enabled: boolean, onLongPress: (block: Element) => void): void {
  const handler = useRef(onLongPress);
  useEffect(() => {
    handler.current = onLongPress;
  });
  // Its own listeners, so they outlive what the long press changes (the selection it starts turns `enabled` off).
  const swallow = useRef(false);
  useEffect(() => {
    const onTouchStart = () => {
      swallow.current = false;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (swallow.current && event.cancelable) event.preventDefault();
    };
    const onSwallowed = (event: Event) => {
      if (!swallow.current) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'click') swallow.current = false;
    };
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    document.addEventListener('click', onSwallowed, true);
    document.addEventListener('contextmenu', onSwallowed, true);
    return () => {
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchend', onTouchEnd, true);
      document.removeEventListener('click', onSwallowed, true);
      document.removeEventListener('contextmenu', onSwallowed, true);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: { x: number; y: number } | null = null;
    const cancel = () => {
      clearTimeout(timer);
      timer = undefined;
      start = null;
    };
    const onTouchStart = (event: TouchEvent) => {
      cancel();
      const touch = event.touches[0];
      if (event.touches.length !== 1 || !touch || !(event.target instanceof Element)) return;
      const block = longPressBlock(event.target);
      if (!block) return;
      start = { x: touch.clientX, y: touch.clientY };
      timer = setTimeout(() => {
        timer = undefined;
        const selection = document.getSelection();
        if (selection && !selection.isCollapsed && selection.toString().trim() !== '') return;
        swallow.current = true;
        handler.current(block);
        navigator.vibrate?.(10);
      }, LONG_PRESS_MS);
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      if (Math.abs(touch.clientX - start.x) > SLOP_PX || Math.abs(touch.clientY - start.y) > SLOP_PX) cancel();
    };
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    document.addEventListener('touchend', cancel, true);
    document.addEventListener('touchcancel', cancel, true);
    document.addEventListener('scroll', cancel, true);
    return () => {
      cancel();
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', cancel, true);
      document.removeEventListener('touchcancel', cancel, true);
      document.removeEventListener('scroll', cancel, true);
    };
  }, [enabled]);
}
