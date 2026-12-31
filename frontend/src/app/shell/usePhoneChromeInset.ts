/**
 * @file usePhoneChromeInset.ts
 * @description Lets the phone's lists scroll under the header: the header, the display switch and the offline pill (while it shows, with its 8 px gap) float over the stage in one chrome block, and this keeps two properties on the stage at the block's height: `--phone-top`, the inset a list rests at when scrolled to the top, and `--stage-pin`, the edge a sticky header must pin to so no content shows between the bar and the header (`lib/stageScroll.ts`).
 * Used by: AppShell (the phone stage).
 */
import { useLayoutEffect, type RefObject } from 'react';

export function usePhoneChromeInset(stage: RefObject<HTMLElement | null>, chrome: RefObject<HTMLElement | null>, active: boolean, switchShown = false): void {
  useLayoutEffect(() => {
    const main = stage.current;
    const bar = chrome.current;
    if (!active || !main || !bar) return;
    const measure = () => {
      const { height, bottom } = bar.getBoundingClientRect();
      main.style.setProperty('--stage-pin', `${Math.max(0, Math.round(bottom - main.getBoundingClientRect().top))}px`);
      main.style.setProperty('--phone-top', `${Math.ceil(height)}px`);
    };
    measure();
    // A resize callback runs after layout, so its reads are free.
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      main.style.removeProperty('--stage-pin');
      main.style.removeProperty('--phone-top');
    };
    // `switchShown` is a dependency so the inset is measured in the same layout pass that mounts the display switch, not a resize callback later (which would show as a jump).
  }, [stage, chrome, active, switchShown]);
}
