/**
 * @file useSubPanel.ts
 * @description What every page the base's side panel steps into does while it shows (a field, a view's or a block's settings): the panel takes its wide size, as it does for any form, and Esc returns to what the panel showed before from anywhere that does not use the key itself (a text field, a menu, a list or a dialog keeps it; a checkbox does not).
 * Used by: the field panel and the settings panel.
 */
import { useEffect } from 'react';
import { useStageStore } from '@frameer/shell/stageStore';

/** Takes the panel's wide size while mounted, and calls `onBack` on an Esc no control kept for itself. */
export function useSubPanel(onBack: () => void): void {
  useEffect(() => {
    useStageStore.getState().setPanelWide(true);
    return () => useStageStore.getState().setPanelWide(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      // A text field keeps Esc (it may cancel an edit); a checkbox or a radio does not use it.
      if (event.target instanceof HTMLElement && event.target.closest('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [role="combobox"], [role="menu"], [role="dialog"], [role="listbox"]')) return;
      onBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);
}
