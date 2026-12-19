/**
 * @file SmartRecordList.tsx
 * @description The matches of a records smart folder ("Every row assigned to me that is due this week"): one row per record with its name, its base and the date it sorts by; choosing one opens the base with the record panel (`?row=`). Records are not items, so they have their own list instead of the item rows.
 * Used by: the saved view and the editor's preview.
 */
import { useRouter } from '@tanstack/react-router';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import type { SmartRecord } from '@/api/smartApi';
import { recordHref } from '@/items/hrefs';
import { relativeTime } from '@/lib/format';

interface Props {
  records: readonly SmartRecord[];
  loading: boolean;
  label: string;
  /** Sizing of the scroll container; it fills its parent by default. */
  className?: string;
}

function dateChip(date: string): string {
  const day = date.slice(0, 10);
  return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function SmartRecordList({ records, loading, label, className = 'min-h-0 flex-1' }: Props) {
  const router = useRouter();
  if (records.length === 0) {
    return (
      <div className="rounded-[var(--radius-list)] border border-[var(--line)]">
        {loading ? (
          <p className="px-4 py-10 text-center text-sm text-[var(--ink-2)]">Looking…</p>
        ) : (
          <EmptyState kind="search" title="Nothing matches yet">
            No record of the bases in scope matches these rules.
          </EmptyState>
        )}
      </div>
    );
  }
  return (
    <ul aria-label={label} data-testid="smart-records" className={`${className} overflow-auto rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]`}>
      {records.map((record) => (
        <li key={`${record.base}:${record.id}`} className="border-b border-[var(--line)] last:border-b-0">
          <a
            href={recordHref(record.base, record.id)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              router.history.push(recordHref(record.base, record.id));
            }}
            className="flex h-11 items-center gap-3 px-3.5 text-sm outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
          >
            <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{record.title || 'Untitled'}</span>
            <span className="hidden max-w-[160px] flex-none truncate text-xs text-[var(--ink-2)] sm:inline">{record.baseName}</span>
            <span className="flex-none rounded-full bg-[var(--paper-3)] px-2 py-0.5 text-xs font-medium text-[var(--ink-2)]">{record.date ? dateChip(record.date) : relativeTime(record.updated)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
