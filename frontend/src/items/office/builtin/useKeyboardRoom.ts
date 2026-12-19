/**
 * @file useKeyboardRoom.ts
 * @description How much of an element the on-screen keyboard covers: the part of its box below the visible area (the visual viewport). The built-in office editor pads its pane by that much while a keyboard is up, so the editors fit their slide, page or grid into what is left and the text being typed stays in view.
 *
 * Measured against the element itself rather than the window, because the editor's pane does not reach the bottom of the screen (Quick Look's bar is under it). A loss under 150 px is browser chrome (the address bar), not a keyboard.
 * Used by: BuiltinOfficeEditor.
 */
import { useEffect, useState, type RefObject } from 'react';

const KEYBOARD_THRESHOLD_PX = 150;

/** Pixels of `ref`'s box hidden under the keyboard, or 0 when no keyboard is up. */
export function useKeyboardRoom(ref: RefObject<HTMLElement | null>): number {
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const viewport = typeof window === 'undefined' ? null : window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const el = ref.current;
      const keyboardUp = window.innerHeight - viewport.height > KEYBOARD_THRESHOLD_PX;
      const hidden = el && keyboardUp ? el.getBoundingClientRect().bottom - (viewport.offsetTop + viewport.height) : 0;
      setCovered(Math.max(0, Math.round(hidden)));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    measure();
    return () => {
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
    };
  }, [ref]);
  return covered;
}
