/**
 * @file TableNotices.tsx
 * @description The two quiet notices above a table: the compatibility banner for a table in an older format (it holds database features the table block does not have), and the "Make it a database" chip for a table just pasted from a spreadsheet.
 * Used by: the Table element.
 *
 * Neither changes the document. Dismissing the banner is remembered per person, on the server (`dismissedNoticesStore`), so it stays dismissed on their other devices; nothing shows until that copy has been read.
 */
import { useEffect, useState } from 'react';
import { Database, X } from '@/items/icons/lucide';
import { databaseFeatures, type ConvertibleTable } from '@/lib/table/tableToBase';
import { useDismissedNoticesStore } from '@/stores/dismissedNoticesStore';
import { pasteChipRemaining } from '../pasteChip';

type BannerProps = {
  table: ConvertibleTable;
  tableId: string;
  canConvert: boolean;
  onConvert: () => void;
};

/** Says what an older table used, and offers the conversion. Nothing when the table is plain or the banner was dismissed. */
export function CompatibilityBanner({ table, tableId, canConvert, onConvert }: BannerProps) {
  const dismissed = useDismissedNoticesStore((s) => s.tableBanners[tableId] === true);
  const loaded = useDismissedNoticesStore((s) => s.loaded);
  const features = databaseFeatures(table);
  if (!features.any || dismissed || !loaded) return null;

  const dismiss = () => useDismissedNoticesStore.getState().dismissTableBanner(tableId);

  return (
    <div
      contentEditable={false}
      role="note"
      data-testid="table-compat-banner"
      className="yoopta-table-banner mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] px-3 py-2 text-sm text-[var(--color-text-secondary)]"
    >
      <span className="min-w-0 flex-1">
        This table used database features ({features.summary}). Convert it to a database to keep them.
        {(features.filtered || features.sorted) && ' It is shown unsorted and unfiltered here; every row is still present.'}
      </span>
      {canConvert && (
        <button type="button" onClick={onConvert} className="rounded-md px-2 py-1 font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]">
          {features.filtered || features.sorted ? 'Apply the old sort/filter once' : 'Convert to database'}
        </button>
      )}
      <button type="button" aria-label="Dismiss" onClick={dismiss} className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--color-surface-hover)]">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

type ChipProps = { tableId: string; onConvert: () => void };

/** For the first ten seconds after a paste from a spreadsheet. */
export function PasteChip({ tableId, onConvert }: ChipProps) {
  const [remaining, setRemaining] = useState(() => pasteChipRemaining(tableId));

  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setRemaining(0), remaining);
    return () => clearTimeout(timer);
  }, [remaining]);

  if (remaining <= 0) return null;
  return (
    <button
      type="button"
      contentEditable={false}
      data-testid="table-paste-chip"
      onClick={onConvert}
      // The label is drawn (::after), with the button named by aria-label: an action, not words of the table, so it stays out of the table's text (copy, innerText).
      aria-label="Make it a database"
      data-label="Make it a database"
      className="mb-2 inline-flex select-none items-center gap-1.5 rounded-full border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] px-3 py-1 text-xs font-medium text-[var(--color-text-secondary)] after:content-[attr(data-label)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
    >
      <Database className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}
