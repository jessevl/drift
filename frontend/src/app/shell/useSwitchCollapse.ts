/**
 * @file useSwitchCollapse.ts
 * @description Lets the phone's Files | Photos switch scroll away with the content. The stage's vertical scroller (a view's own `[data-stage-scroll]` or the stage's scroll box) is read on every scroll and written to the stage as `--switch-p` (0 at the top, 1 once the list has moved the switch's height) straight to the DOM, so scrolling never re-renders; the switch's box shrinks by it. usePhoneChromeInset re-pins `--stage-pin` when it changes, so a sticky header (the Photos day header) pins under the bar once the switch is gone, while `--phone-top` keeps the open height and the list never reflows.
 * The same pattern as Frameer's large title (`useLargeTitleScroll`), with its own variable: Photos has no large title, and a folder has both.
 * Used by: DriveSwitch.
 */
import { useEffect, type RefObject } from 'react';

/** The switch's height with its 12 px top margin: the distance it takes to scroll it away. */
export const SWITCH_PX = 60;

/** 0 while the list is at the top, 1 once it has scrolled the switch's height. */
export function switchProgress(scrollTop: number): number {
  return Math.min(1, Math.max(0, scrollTop / SWITCH_PX));
}

/** Whether a scroll event's target is the stage's vertical scroller (not a horizontal strip such as Memories, nor a sheet's list). */
export function isStageScroller(target: HTMLElement, stage: HTMLElement): boolean {
  return target.hasAttribute('data-stage-scroll') || target.parentElement === stage;
}

/** Tracks the stage that holds `ref`; `key` (the route) starts each page back at 0, since its list starts at the top. */
export function useSwitchCollapse(ref: RefObject<HTMLElement | null>, enabled: boolean, key: string): void {
  useEffect(() => {
    const stage = ref.current?.closest<HTMLElement>('main');
    if (!stage || !enabled) return;
    stage.style.setProperty('--switch-p', '0');
    const onScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !isStageScroller(target, stage)) return;
      const next = String(switchProgress(target.scrollTop));
      if (stage.style.getPropertyValue('--switch-p') !== next) stage.style.setProperty('--switch-p', next);
    };
    stage.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      stage.removeEventListener('scroll', onScroll, { capture: true });
      stage.style.removeProperty('--switch-p');
    };
  }, [ref, enabled, key]);
}
