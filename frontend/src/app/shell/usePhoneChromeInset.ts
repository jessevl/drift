/**
 * @file usePhoneChromeInset.ts
 * @description Lets the phone's lists scroll under the pill header: the header, the display switch and the offline pill (while it shows, with its 8 px gap) float over the stage in one chrome block, and this keeps `--phone-top` on the stage at their height with the large title fully open (the inset a list rests at when scrolled to the top). While the large title collapses the height shrinks, but the inset stays: content passes under the bar instead of the list reflowing as you scroll.
 * The Files | Photos switch scrolls away the same way (`--switch-p`): while either is collapsing the inset stays at its open value.
 * It also keeps `--stage-pin` on the stage: the live bottom edge of the chrome (it follows the collapsing title), which is where a sticky header must pin so no content shows between the bar and the header (`lib/stageScroll.ts`).
 * Used by: AppShell (the phone stage).
 */
import { useLayoutEffect, type RefObject } from 'react';

/** `--title-p` is written by Frameer's header while the large title collapses, `--switch-p` by the Drive switch while it scrolls away (0 open, 1 gone). */
const OPEN = 0.01;
const COLLAPSE_VARS = ['--title-p', '--switch-p'] as const;
const collapsed = (main: HTMLElement): boolean => COLLAPSE_VARS.some((name) => Number.parseFloat(main.style.getPropertyValue(name) || '0') > OPEN);
const collapseState = (main: HTMLElement): string => COLLAPSE_VARS.map((name) => main.style.getPropertyValue(name)).join('|');

export function usePhoneChromeInset(stage: RefObject<HTMLElement | null>, chrome: RefObject<HTMLElement | null>, active: boolean, switchShown = false): void {
  useLayoutEffect(() => {
    const main = stage.current;
    const bar = chrome.current;
    if (!active || !main || !bar) return;
    const pin = () => {
      const bottom = `${Math.max(0, Math.round(bar.getBoundingClientRect().bottom - main.getBoundingClientRect().top))}px`;
      if (main.style.getPropertyValue('--stage-pin') !== bottom) main.style.setProperty('--stage-pin', bottom);
    };
    const measure = () => {
      pin();
      if (collapsed(main)) return;
      main.style.setProperty('--phone-top', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    };
    measure();
    // A resize callback runs after layout, so its reads are free.
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    // The title's and the switch's collapse are written as `--title-p` and `--switch-p` on the stage; the bar's edge moves with them.
    // Other style writes on the stage (a page change, the two properties written here) leave the bar where it is: measuring for
    // them forced a layout in the middle of every navigation (about 40 ms on the phone when a folder opened), so only a new
    // collapse value measures.
    let seen = collapseState(main);
    const mutations = new MutationObserver(() => {
      const now = collapseState(main);
      if (now === seen) return;
      seen = now;
      measure();
    });
    mutations.observe(main, { attributes: true, attributeFilter: ['style'] });
    return () => {
      observer.disconnect();
      mutations.disconnect();
      main.style.removeProperty('--stage-pin');
      main.style.removeProperty('--phone-top');
    };
    // `switchShown` is a dependency so the inset is measured in the same layout pass that mounts the display switch, not a resize callback later (which would show as a jump).
  }, [stage, chrome, active, switchShown]);
}
