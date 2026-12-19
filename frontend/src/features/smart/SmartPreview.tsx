/**
 * @file SmartPreview.tsx
 * @description The Preview tab of the side panel for a smart folder: the rule sentence, the capped count and the first five matches.
 * Used by: the preview slot of the `smart` type.
 */
import { useMemo } from 'react';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useSmartDoc } from '@/stores/smartDocStore';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import { countLabelOf } from '@/items/smart/matchCount';
import { smartSentence } from './sentence';
import { useSmartResults } from '@/items/smart/useSmartResults';

const SHOWN = 5;

export function SmartPreview({ itemId }: { itemId: string }) {
  const doc = useSmartDoc(itemId);
  const byId = useItemsStore((s) => s.byId);
  const names = usePeopleStore((s) => s.names);
  const results = useSmartResults(useMemo(() => (doc ? { id: itemId } : null), [doc, itemId]));
  if (doc === undefined) return <p className="text-sm text-[var(--ink-2)]">Loading…</p>;
  if (doc === null) return <p className="text-sm text-[var(--ink-2)]">These rules cannot be read.</p>;
  const sentence = smartSentence(doc, { folder: (id) => byId[id]?.name ?? '', user: (id) => names[id] ?? '' });
  return (
    <div className="flex flex-col gap-3" data-testid="smart-preview">
      <p className="text-sm text-[var(--ink)]">{sentence}</p>
      <p className="text-xs font-medium text-[var(--ink-2)]">{countLabelOf(results.total, results.capped, results.loading)}</p>
      <ul aria-label="First matches" className="flex flex-col gap-1">
        {results.records.slice(0, SHOWN).map((record) => (
          <li key={`r:${record.base}:${record.id}`} className="truncate text-sm text-[var(--ink)]">
            {record.title || 'Untitled'} <span className="text-[var(--ink-2)]">· {record.baseName}</span>
          </li>
        ))}
        {results.rows.slice(0, SHOWN).map((row) => (
          <li key={`i:${row.item.id}`} className="flex items-center gap-2 text-sm text-[var(--ink)]">
            <ItemGlyph item={row.item} size="sm" />
            <span className="min-w-0 truncate">
              <ItemName name={row.item.name} type={row.item.type} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
