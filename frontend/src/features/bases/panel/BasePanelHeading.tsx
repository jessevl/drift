/**
 * @file BasePanelHeading.tsx
 * @description The heading of a base's side panel, in the docked bar on desktop and at the top of the sheet on a phone: it says what the panel shows, "Chart settings", "Pivot settings", "View settings", "Block settings", "Field", "New field", "Record" or "About this base", so the bar never names About while something else is open.
 * Used by: the shell's side panel registry (app/shell/AppSidePanel.tsx).
 */
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { basePanelHeading } from './basePanelHeading';

export function BasePanelHeading() {
  const field = useBaseRecordStore((s) => s.field);
  const settings = useBaseRecordStore((s) => s.settings);
  const openRowId = useBaseRecordStore((s) => s.openRowId);
  const baseId = useBaseRecordStore((s) => s.baseId);
  const viewType = useBaseDocStore((s) => (settings && baseId ? s.docs[baseId]?.views[settings.viewId]?.type : undefined));
  return <h2 className="min-w-0 flex-1 truncate pl-1 text-[14.5px] font-semibold text-[var(--ink)]">{basePanelHeading({ field, settings, openRowId, viewType })}</h2>;
}
