/**
 * @file HistoryTab.tsx
 * @description The history of one record in the side panel: the last 50 changes of the row, newest first, each with who changed which field and the old and new value as the grid would show them, and the comments added to it (their text). The server keeps 90 days.
 * Used by: the record panel.
 */
import { useEffect, useState } from 'react';
import { fetchRowHistory, type HistoryEvent } from '@/api/baseTransferApi';
import { cellText } from '@/items/bases/format';
import type { BaseDoc, CellValue } from '@/items/bases/types';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { relativeTime } from '@/lib/format';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore, selectPersonName } from '@/stores/peopleStore';

function ActorName({ id }: { id: string }) {
  const name = usePeopleStore(selectPersonName(id));
  return <span className="font-medium text-[var(--ink)]">{id === '' ? 'Someone' : name}</span>;
}

function ActorFace({ id }: { id: string }) {
  return <PersonAvatar userId={id} />;
}

function shown(doc: BaseDoc, fieldId: string, value: CellValue): string {
  const field = doc.fields[fieldId];
  if (value === null || value === undefined) return 'empty';
  if (!field) return String(value);
  return cellText(field, value) || 'empty';
}

/** The history event a comment writes (`after` is `{comment, text}`). */
const COMMENT = '_comment';

function commentText(after: CellValue): string {
  return typeof after === 'object' && after !== null && !Array.isArray(after) && typeof (after as { text?: unknown }).text === 'string' ? (after as { text: string }).text : '';
}

export function HistoryTab({ doc, baseId, rowId, version }: { doc: BaseDoc; baseId: string; rowId: string; version: string }) {
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const workspace = useItemsStore((s) => s.byId[baseId]?.workspace);

  useEffect(() => {
    if (workspace) void usePeopleStore.getState().load(workspace);
  }, [workspace]);

  // `version` (the row's updated time) refetches the list after an edit made while the tab is open.
  useEffect(() => {
    let live = true;
    fetchRowHistory(baseId, rowId)
      .then((list) => live && (setEvents(list), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [baseId, rowId, version]);

  if (failed && !events) return <p role="alert" className="text-sm text-[var(--ink-2)]">History is not available offline.</p>;
  if (!events) return <p className="text-sm text-[var(--ink-2)]">Loading…</p>;
  if (events.length === 0) return <p className="text-sm text-[var(--ink-2)]" data-testid="history-empty">No changes recorded yet.</p>;
  return (
    <ol className="flex flex-col gap-3" aria-label="Changes to this row" data-testid="history-list">
      {events.map((e) => (
        <li key={e.id} className="flex gap-2 text-[13px]">
          <ActorFace id={e.actor} />
          <div className="min-w-0">
            <p className="text-[var(--ink-2)]">
              <ActorName id={e.actor} />{' '}
              {e.field === '_restored' ? 'restored this row' : e.field === COMMENT ? 'commented' : <>changed <b className="font-medium text-[var(--ink)]">{doc.fields[e.field]?.name ?? 'a field'}</b></>}
              <span className="ml-1 text-xs">· {relativeTime(e.created)}</span>
            </p>
            {e.field === COMMENT ? (
              <p className="break-words text-[var(--ink)]" data-testid="history-comment">
                {commentText(e.after)}
              </p>
            ) : e.field === '_restored' ? null : (
              <p className="break-words text-[var(--ink-2)]">
                <span className="line-through">{shown(doc, e.field, e.before)}</span> <span aria-hidden="true">→</span> <span className="sr-only">to</span>{' '}
                <span className="text-[var(--ink)]">{shown(doc, e.field, e.after)}</span>
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
