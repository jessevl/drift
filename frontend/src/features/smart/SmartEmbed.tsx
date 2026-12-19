/**
 * @file SmartEmbed.tsx
 * @description The body of a smart folder embedded in a page: "live · 6", the first eight matches (an item opens), "N more" and an Open link. Offline it evaluates the rules from the synced items when it can (noting "offline, from this device"), and otherwise shows the server's last answer. It follows the folder live (500 ms after an event, and on focus), A trashed folder says it is in the Trash.
 * Used by: the embed slot of the `smart` type (the page editor's item embed, `/smart`).
 */
import { useMemo, useSyncExternalStore } from 'react';
import { useItemCommands } from '@/items/actions/useItemCommands';
import { itemHref } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import { AppLink } from '@frameer/shell/AppLink';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useSmartDoc } from '@/stores/smartDocStore';
import { countLabelOf } from '@/items/smart/matchCount';
import { useSmartResults } from '@/items/smart/useSmartResults';
import { localRowsOf } from './localRows';

const SHOWN = 8;

function subscribeOnline(callback: () => void): () => void {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}
const isOnline = () => navigator.onLine;

export function SmartEmbed({ itemId }: { itemId: string }) {
  const item = useItemsStore((s) => s.byId[itemId]);
  const doc = useSmartDoc(itemId);
  const commands = useItemCommands();
  const trashed = Boolean(item?.deleted);
  const results = useSmartResults(useMemo(() => (doc && !trashed ? { id: itemId } : null), [doc, trashed, itemId]));

  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  const byId = useItemsStore((s) => s.byId);
  const states = useItemStateStore((s) => s.byItem);
  // Offline, the synced items answer the rules by themselves; a rule over data the device does not hold keeps the server's last answer.
  const local = useMemo(() => (!online && doc && !trashed ? localRowsOf(doc, { byId, states }) : null), [online, doc, trashed, byId, states]);

  if (!item) return null;
  if (trashed) {
    return (
      <p data-testid="smart-embed" className="px-3 py-3 text-sm italic text-[var(--ink-2)]">
        This smart folder is in the Trash.
      </p>
    );
  }
  if (doc === null) return <p className="px-3 py-3 text-sm text-[var(--ink-2)]">These rules cannot be read.</p>;

  const rows = local ? local.rows : results.rows;
  const total = local ? local.total : results.total;
  const shown = rows.slice(0, SHOWN);
  const more = (total ?? rows.length) - shown.length;
  const note = local ? 'offline, from this device' : results.offlineAsOf ? `offline, as of ${results.offlineAsOf.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : null;
  return (
    <div data-testid="smart-embed" className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--line)] bg-[var(--paper-2)] px-3 py-1.5 text-xs text-[var(--ink-2)]">
        <span>live · {total === null ? (results.loading ? '…' : '—') : !local && results.capped ? '999+' : total}</span>
        <span className="sr-only">{countLabelOf(total, !local && results.capped, !local && results.loading)}</span>
        {note ? <span data-testid="smart-embed-offline">{note}</span> : null}
        <span className="flex-1" />
        <AppLink href={itemHref(itemId)} className="rounded font-medium text-[var(--coral-ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Open
        </AppLink>
      </div>
      {shown.length === 0 ? <p className="px-3 py-3 text-sm text-[var(--ink-2)]">{!local && results.loading ? 'Looking…' : 'Nothing matches right now.'}</p> : null}
      <ul aria-label={`Matches of ${item.name}`}>
        {shown.map((row) => (
          <li key={`i:${row.item.id}`} data-testid="smart-embed-row" className="flex items-center gap-3 border-b border-[var(--line)] px-3 py-2 last:border-b-0">
            <ItemGlyph item={row.item} size="sm" />
            <button type="button" onClick={() => commands.open(row.item)} className="min-w-0 flex-1 truncate rounded text-left text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              <ItemName name={row.item.name} type={row.item.type} />
            </button>
            {row.why ? <span className="flex-none text-xs text-[var(--ink-2)]">{row.why}</span> : null}
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="px-3 py-2 text-xs text-[var(--ink-2)]">{more} more</p> : null}
    </div>
  );
}
