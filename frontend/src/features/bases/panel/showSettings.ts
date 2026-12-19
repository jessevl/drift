/**
 * @file showSettings.ts
 * @description Opens a view's or a dashboard block's settings in the base's side panel, and the panel itself when it is closed, the way showField opens a field; asked again for the settings already open, it closes them (the Settings buttons toggle).
 * Used by: the base toolbar's Customize entries, and the chart and pivot views' Settings buttons and the dashboard blocks' gear buttons (which also show whether their settings are open).
 */
import { useBaseRecordStore, type OpenSettings } from '@/stores/baseRecordStore';
import { useNavigationStore } from '@/stores/navigationStore';

/** Whether these settings are the ones the panel shows now (and the panel is open). */
export function settingsShown(open: OpenSettings | null, panelOpen: boolean, wanted: OpenSettings): boolean {
  if (!open || !panelOpen || open.kind !== wanted.kind || open.viewId !== wanted.viewId) return false;
  return open.kind === 'view' || (wanted.kind === 'block' && open.blockId === wanted.blockId);
}

/** Whether these settings show now: their Settings button is drawn pressed. */
export function useSettingsShown(wanted: OpenSettings): boolean {
  const open = useBaseRecordStore((s) => s.settings);
  const panelOpen = useNavigationStore((s) => s.sidePanelOpen);
  return settingsShown(open, panelOpen, wanted);
}

export function showSettings(settings: OpenSettings): void {
  useBaseRecordStore.getState().openSettings(settings);
  useNavigationStore.getState().setSidePanelOpen(true);
}

/** The Settings buttons: open the settings, or close them when they are the ones showing. */
export function toggleSettings(settings: OpenSettings): void {
  const panelOpen = useNavigationStore.getState().sidePanelOpen;
  if (settingsShown(useBaseRecordStore.getState().settings, panelOpen, settings)) useBaseRecordStore.getState().closeSettings();
  else showSettings(settings);
}
