/**
 * @file TransferMenu.tsx
 * @description The Export menu and the Import dialog of a base, opened from the toolbar's overflow menu. Export offers CSV, TSV and JSON (streamed by the server, as the grid shows them or as stored) and XLSX (built in the browser, with a toast counting the rows read and a note for what did not fit), for the current view or all fields and rows. Import opens the wizard.
 * Used by: the base toolbar.
 */
import { lazy, Suspense } from 'react';
import { toastError, toastSuccess, toastWarning, useToastStore } from '@frameer/components';
import { downloadExport, type ExportFormat } from '@/api/baseTransferApi';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import type { PanelAnchor } from '@/items/ui/anchor';
import type { BaseDoc, ViewDef } from '@/items/bases/types';
import { flushBase } from '@/sync/bases/baseRows';
import { exportXlsx, type XlsxScope } from './exportXlsx';

const ImportWizard = lazy(() => import('./ImportWizard').then((m) => ({ default: m.ImportWizard })));

interface Props {
  baseId: string;
  workspace: string;
  name: string;
  doc: BaseDoc;
  view: ViewDef;
}

const today = () => new Date().toLocaleDateString('en-CA');

/** A toast that counts the rows read while a workbook is built (one toast, replaced as the count grows). */
function progressToast(): { update: (rows: number) => void; dismiss: () => void } {
  const toasts = useToastStore.getState();
  let id = toasts.addToast({ type: 'info', message: 'Building the workbook…', duration: 600_000 });
  let shown = 0;
  return {
    update: (rows) => {
      if (rows - shown < 5000) return;
      shown = rows;
      toasts.removeToast(id);
      id = toasts.addToast({ type: 'info', message: `Building the workbook: ${rows.toLocaleString()} rows read…`, duration: 600_000 });
    },
    dismiss: () => toasts.removeToast(id),
  };
}

/** Builds the workbook after the offline queue reached the server, then says what was saved and what did not fit. */
async function runXlsxExport(baseId: string, build: (onProgress: (rows: number) => void) => Promise<{ rows: number; notes: string[] }>): Promise<void> {
  const progress = progressToast();
  try {
    await flushBase(baseId).catch(() => false);
    const done = await build(progress.update);
    progress.dismiss();
    if (done.notes.length > 0) toastWarning(done.notes.join(' '));
    else toastSuccess(`Saved ${done.rows.toLocaleString()} rows as a workbook`);
  } catch (error) {
    progress.dismiss();
    toastError(error instanceof Error ? error.message : 'Could not build the workbook');
  }
}

/** The formats to export in, as a menu under `anchor`. */
export function ExportMenu({ baseId, workspace, name, doc, view, anchor, onClose }: Props & { anchor: PanelAnchor; onClose: () => void }) {
  const server = (format: ExportFormat, scoped: boolean, raw: boolean): MenuEntry => ({
    id: `${format}-${scoped ? 'view' : 'all'}-${raw ? 'raw' : 'shown'}`,
    label: `${format.toUpperCase()}${raw ? ', stored values' : ''}`,
    // Edits still in the offline queue reach the server first, so the file holds what the grid shows.
    onSelect: () => void flushBase(baseId).catch(() => false).then(() => downloadExport(baseId, { format, viewId: scoped ? view.id : undefined, raw, today: today() })),
  });
  const xlsx = (scope: XlsxScope): MenuEntry => ({
    id: `xlsx-${scope}`,
    label: 'XLSX',
    onSelect: () => void runXlsxExport(baseId, (onProgress) => exportXlsx(baseId, workspace, name, doc, view, scope, onProgress)),
  });

  const entries: MenuEntry[] = [
    { ...server('csv', true, false), heading: `Current view: ${view.name}` },
    server('tsv', true, false),
    server('json', true, false),
    xlsx('view'),
    { ...server('csv', false, false), heading: 'All fields and rows', divider: true },
    xlsx('all'),
    { ...server('json', false, true), id: 'json-all-raw', label: 'JSON, stored values' },
  ];
  return (
    <FloatingPanel anchor={anchor} onClose={onClose} label="Export" role="menu">
      <MenuList entries={entries} onDone={onClose} />
    </FloatingPanel>
  );
}

/** The import wizard, loaded when it opens. */
export function ImportDialog({ baseId, onClose }: { baseId: string; onClose: () => void }) {
  return (
    <Suspense fallback={null}>
      <ImportWizard target={{ baseId }} onClose={onClose} />
    </Suspense>
  );
}
