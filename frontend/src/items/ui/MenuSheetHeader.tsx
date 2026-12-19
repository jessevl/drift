/**
 * @file MenuSheetHeader.tsx
 * @description The head of the item menu: the item's glass icon, its name and, on the phone sheet, one meta line ("Mon · 55 KB"); several items read "3 items".
 * Used by: the item menu in ItemOverlays (compact on desktop, full in the bottom sheet).
 */
import { useState } from 'react';
import { metaLineOf } from '@/items/children/metaLine';
import { ItemGlyph } from '@/items/ItemGlyph';
import { shownName, type NameContext } from '@/items/registry';
import type { Item } from '@/items/types';

/** `compact` is the head of a desktop menu: the glass icon and the name on one short line, without the meta line. */
export function MenuSheetHeader({ items, compact = false, names = 'app' }: { items: readonly Item[]; compact?: boolean; names?: NameContext }) {
  const [first] = items;
  // The sheet is short-lived; the time is read once when it opens so the meta line stays put.
  const [now] = useState(() => Date.now());
  if (!first) return null;
  const single = items.length === 1;
  return (
    <div className={compact ? 'flex items-center gap-2.5 px-2 pb-2.5 pt-1' : 'flex items-center gap-3'}>
      {single ? <ItemGlyph item={first} /> : null}
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className={`truncate font-semibold ${compact ? 'text-[13.5px]' : 'text-base'}`}>{single ? shownName(first.name, first.type, names) : `${items.length} items`}</span>
        {single && !compact ? <span className="truncate text-[13px] text-[var(--ink-2)]">{metaLineOf(first, now)}</span> : null}
      </div>
    </div>
  );
}
