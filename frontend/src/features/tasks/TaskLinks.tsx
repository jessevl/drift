/**
 * @file TaskLinks.tsx
 * @description "Links" on a task's Details tab: the record of a base the task was made from ("From Base › Record", opening the record panel), the items (pages, task lists, whiteboards, folders, files) the task links to, each a row that opens the item with a remove button, and "Add link" which opens the item picker. A link to an item this device does not hold shows the name stored with it, dimmed; a link to another task (from an import) opens that task in the panel.
 *
 * Used by: TaskDetailPane.
 */
import { useState } from 'react';
import { Database, Plus, SquareCheck, X } from '@/items/icons/lucide';
import { AppLink } from '@frameer/shell/AppLink';
import { hrefOf, recordHref } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemPicker } from '@/items/ItemPicker';
import { ItemName } from '@/items/ui/ItemName';
import { useItemsStore } from '@/stores/itemsStore';
import { openTaskInPanel } from '@/stores/taskUiStore';
import { addLinkedItem, removeLinkedItem } from './linkedItemEdits';
import type { LinkedItem } from './types';

const ROW = 'flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

function LinkRow({ link, onRemove }: { link: LinkedItem; onRemove: () => void }) {
  const item = useItemsStore((s) => (link.type === 'task' || link.type === 'row' ? undefined : s.byId[link.id]));
  const label = item?.name ?? (link.title || 'Unknown item');
  return (
    <li className="flex items-center gap-1">
      {link.type === 'row' && link.base ? (
        <AppLink href={recordHref(link.base, link.id)} className={ROW} data-testid="task-from-row">
          <Database className="h-5 w-5 flex-none p-0.5 text-[var(--ink-2)]" aria-hidden="true" />
          <span className="truncate">From {label}</span>
        </AppLink>
      ) : link.type === 'task' ? (
        <button type="button" onClick={() => openTaskInPanel(link.id)} className={ROW}>
          <SquareCheck className="h-5 w-5 flex-none p-0.5 text-[var(--ink-2)]" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </button>
      ) : item ? (
        <AppLink href={hrefOf(item)} className={ROW}>
          <ItemGlyph item={item} size="sm" />
          <ItemName name={item.name} type={item.type} />
        </AppLink>
      ) : (
        <span className={`${ROW} cursor-default italic opacity-60 hover:bg-transparent`} title="This item is not on this device or was deleted">
          <ItemGlyph item={{ type: link.type === 'row' ? 'base' : link.type, name: link.title }} size="sm" />
          <span className="truncate">{label}</span>
        </span>
      )}
      <button
        type="button"
        aria-label={`Remove link to ${label}`}
        onClick={onRemove}
        className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  );
}

export function TaskLinks({ links, onChange }: { links: readonly LinkedItem[] | undefined; onChange: (next: LinkedItem[]) => void }) {
  const [picking, setPicking] = useState(false);
  const current = links ?? [];
  return (
    <section aria-label="Links" className="flex flex-col gap-1.5">
      <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Links</p>
      {current.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {current.map((link) => (
            <LinkRow key={link.id} link={link} onRemove={() => onChange(removeLinkedItem(current, link.id))} />
          ))}
        </ul>
      ) : null}
      <button
        type="button"
        onClick={() => setPicking(true)}
        className="flex h-9 items-center gap-2 self-start rounded-lg px-1 text-sm [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:px-2 font-medium text-[var(--coral-ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add link
      </button>
      {picking ? <ItemPicker title="Link to an item" onClose={() => setPicking(false)} onPick={(item) => onChange(addLinkedItem(current, item))} /> : null}
    </section>
  );
}
