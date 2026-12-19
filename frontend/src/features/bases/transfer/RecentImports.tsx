/**
 * @file RecentImports.tsx
 * @description "Recent imports" of a base in About this base: each import with its file, who ran it and when, the rows it added and the records it updated, and "Undo" that takes it back whole (its rows to the trash, the values it replaced restored, the fields and options it added removed, or the base it made deleted).
 * Used by: About this base (features/bases/panel/AboutBase.tsx).
 */
import { useEffect, useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { listImports, type ImportRecord } from '@/api/baseTransferApi';
import { relativeTime } from '@/lib/format';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { undoWholeImport } from './runImport';

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
const FOCUS = 'focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

/** What one import did, in a few words. */
function importSummary(r: Pick<ImportRecord, 'rows' | 'updated' | 'unchanged' | 'undone'>): string {
  if (r.undone) return 'undone';
  const parts = [`${r.rows.toLocaleString()} ${r.rows === 1 ? 'row' : 'rows'} added`];
  if (r.updated > 0) parts.push(`${r.updated.toLocaleString()} updated`);
  return parts.join(', ');
}

function Entry({ record, readOnly, onUndo }: { record: ImportRecord; readOnly: boolean; onUndo: () => void }) {
  const actor = usePeopleStore(selectPersonName(record.actor));
  return (
    <li className="flex items-start gap-2 rounded-xl bg-[var(--paper-2)] px-2.5 py-2 text-[13px]">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[var(--ink)]">{record.name || 'Import'}</div>
        <div className="text-xs text-[var(--ink-2)]">
          {actor || 'Someone'} · {relativeTime(record.created)} · {importSummary(record)}
        </div>
      </div>
      {!readOnly && !record.undone && (record.rows > 0 || record.updated > 0) ? (
        <button type="button" onClick={onUndo} className={`rounded-full px-2 py-0.5 text-[12.5px] font-semibold text-[var(--coral-ink)] hover:bg-[var(--hover)] ${FOCUS}`}>
          Undo
        </button>
      ) : null}
    </li>
  );
}

export function RecentImports({ baseId, version, readOnly }: { baseId: string; version: string; readOnly: boolean }) {
  const [loaded, setLoaded] = useState<{ id: string; list: ImportRecord[] } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let current = true;
    listImports(baseId)
      .then((list) => current && setLoaded({ id: baseId, list }))
      .catch(() => current && setLoaded({ id: baseId, list: [] }));
    return () => {
      current = false;
    };
  }, [baseId, version, tick]);
  const list = loaded?.id === baseId ? loaded.list : [];
  if (list.length === 0) return null;
  const undo = async (record: ImportRecord) => {
    try {
      const res = await undoWholeImport(baseId, record.batch);
      toastSuccess(res.baseDeleted ? 'Import undone; the base it made is in the trash' : `Import undone: ${res.undone.toLocaleString()} rows to the trash, ${res.restored.toLocaleString()} records restored`);
      setTick((t) => t + 1);
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not undo the import');
    }
  };
  return (
    <section className="flex flex-col gap-1.5" aria-label="Recent imports" data-testid="recent-imports">
      <h3 className={KICKER}>Recent imports</h3>
      <ul className="flex flex-col gap-1">
        {list.slice(0, 5).map((record) => (
          <Entry key={record.batch} record={record} readOnly={readOnly} onUndo={() => void undo(record)} />
        ))}
      </ul>
    </section>
  );
}
