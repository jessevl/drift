/**
 * @file BaseSidePanel.tsx
 * @description The side panel of an open base, showing one thing at a time: open settings (a view's or a dashboard block's) or an open field (its settings, or the new-field form) over everything, else the open record (back arrow, "4 of 10", properties, history), else "About this base". The base view tells the shell store which base and rows are open and what is open in the panel; this reads it. The settings, with the chart and pivot settings in them, load when first opened.
 * Used by: the side panel (registered in SidePanel.tsx for the base context).
 */
import { lazy, Suspense } from 'react';
import { useBaseDoc } from '@/stores/baseDocStore';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { useItemsStore } from '@/stores/itemsStore';
import { AboutBase } from './AboutBase';
import { FieldPanel } from './FieldPanel';
import { RecordPanel } from './RecordPanel';

const SettingsPanel = lazy(() => import('./SettingsPanel').then((m) => ({ default: m.SettingsPanel })));

export function BaseSidePanel() {
  const baseId = useBaseRecordStore((s) => s.baseId);
  const openRowId = useBaseRecordStore((s) => s.openRowId);
  const field = useBaseRecordStore((s) => s.field);
  const settings = useBaseRecordStore((s) => s.settings);
  const row = useBaseRecordStore((s) => (s.openRowId ? s.rows.find((r) => r.id === s.openRowId) : undefined));
  const item = useItemsStore((s) => (baseId ? s.byId[baseId] : undefined));
  const doc = useBaseDoc(baseId ?? '');
  if (!baseId || !item || !doc) return <p className="p-[18px] text-sm text-[var(--ink-2)]">Open a base to see it here.</p>;
  const name = item.name.replace(/\.dbase$/i, '');
  if (settings) {
    return (
      <Suspense fallback={<p className="p-[18px] text-sm text-[var(--ink-2)]">Opening the settings…</p>}>
        <SettingsPanel key={settings.kind === 'block' ? `${settings.viewId}:${settings.blockId}` : settings.viewId} baseId={baseId} baseName={name} doc={doc} open={settings} />
      </Suspense>
    );
  }
  if (field) return <FieldPanel key={field.kind === 'field' ? field.id : `new:${field.place?.next ?? ''}:${field.place?.side ?? ''}`} baseId={baseId} baseName={name} workspace={item.workspace} doc={doc} open={field} />;
  if (openRowId && row) return <RecordPanel baseId={baseId} baseName={name} doc={doc} row={row} readOnly={false} />;
  return <AboutBase item={item} doc={doc} readOnly={false} />;
}
