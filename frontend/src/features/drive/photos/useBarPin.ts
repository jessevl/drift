/**
 * @file useBarPin.ts
 * @description Pins an absolutely placed header flush under the floating chrome that is on screen. On a wide screen the docked bar's height (`--stage-top`) is the offset and CSS does it. On the phone `--stage-top` stays at the large title's open height, so once the title collapses the header would hang below a strip of photos; there it reads the stage's live pin edge (`--stage-pin`, which includes the Files | Photos switch; the pill header's bottom when it is not set) on every scroll (no React state, one style write) and sits there.
 * The timeline reads the same line (`usePinLine`): it names the sticky day and hides the day header under it there, not
 * at `--stage-top`, which on a phone is lower once the title has collapsed; between the two lines the day's own header
 * stayed visible under the pinned copy and its text read through the glass.
 * Used by: StickyDay, usePhotosGeometry.
 */
import { useLayoutEffect, useState, type RefObject } from "react";

/** On a phone, the floating chrome's live bottom edge measured from the top of `within`; null on a wide screen (CSS places it there). */
function phonePinTop(within: HTMLElement): number | null {
  const header = document.querySelector('[data-testid="phone-header"]');
  if (!header || !matchMedia("(max-width: 767px)").matches) return null;
  // The stage's own pin edge already includes the Files | Photos switch under the pill header.
  const stage = within.closest("main");
  const pin = stage ? parseFloat(stage.style.getPropertyValue("--stage-pin")) : NaN;
  const edge = Number.isFinite(pin) && stage ? stage.getBoundingClientRect().top + pin : header.getBoundingClientRect().bottom;
  return Math.max(0, Math.round(edge - within.getBoundingClientRect().top));
}

/** Runs `place` now and once per frame while anything scrolls or the window resizes. */
function onEveryFrame(place: () => void): () => void {
  let frame = 0;
  const schedule = () => {
    if (frame === 0)
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
  };
  place();
  // Scroll events do not bubble: capture catches the stage's scroller wherever it is.
  document.addEventListener("scroll", schedule, { capture: true, passive: true });
  window.addEventListener("resize", schedule);
  return () => {
    document.removeEventListener("scroll", schedule, { capture: true });
    window.removeEventListener("resize", schedule);
    if (frame !== 0) cancelAnimationFrame(frame);
  };
}

/** Where the pinned header sits inside the scroller `ref` on a phone (its top, in px from the scroller's top); null on a wide screen. */
export function usePinLine(ref: RefObject<HTMLElement | null>): number | null {
  const [line, setLine] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof matchMedia !== "function") return;
    return onEveryFrame(() => setLine(phonePinTop(el)));
  }, [ref]);
  return line;
}

export function useBarPin(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.offsetParent ?? el?.parentElement;
    if (!el || !(parent instanceof HTMLElement) || typeof matchMedia !== "function") return;
    return onEveryFrame(() => {
      const top = phonePinTop(parent);
      el.style.top = top === null ? "" : `${top}px`;
    });
  }, [ref]);
}
