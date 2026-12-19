/**
 * @file PaletteFilterRow.tsx
 * @description The palette's visible filters: Kind, Date and Who, each a small menu under its button. A pick becomes the same chip the plain-language words make ("pdf from Mila last week"), so typing and clicking are one thing. The full results view shows this row too.
 * Used by: the command palette.
 */
import { useState, type ReactNode } from 'react';
import { ChevronDown } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { kindLabel, type GlyphKind } from '@/items/glyphKinds';
import { MODIFIED_RANGES } from '@/items/viewSettings';
import { MODIFIED_LABELS, withoutChip, type PaletteFilters, type Person } from './queryFilters';

const KINDS: readonly GlyphKind[] = ['pdf', 'document', 'sheet', 'slides', 'image', 'video', 'audio', 'page', 'whiteboard', 'folder', 'archive'];

type Which = 'kind' | 'date' | 'who';

interface Props {
  /** A phone's row: chips that scroll sideways instead of sitting beside the scopes. */
  compact?: boolean;
  filters: PaletteFilters;
  people: readonly Person[];
  me: string;
  onChange: (filters: PaletteFilters) => void;
}

function Pill({ label, on, onOpen }: { label: ReactNode; on: boolean; onOpen: (anchor: PanelAnchor) => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-haspopup="menu"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => onOpen(anchorOf(event.currentTarget))}
      className={`inline-flex h-[30px] flex-none items-center gap-1 pointer-coarse:h-11 whitespace-nowrap rounded-[10px] px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${on ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}
    >
      {label}
      <ChevronDown className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

export function PaletteFilterRow({ compact = false, filters, people, me, onChange }: Props) {
  const [open, setOpen] = useState<{ which: Which; anchor: PanelAnchor } | null>(null);
  const close = () => setOpen(null);

  const kindEntries: MenuEntry[] = KINDS.map((kind) => {
    const on = filters.kinds?.includes(kind) === true;
    return {
      id: `kind-${kind}`,
      label: kindLabel(kind),
      checked: on,
      keepOpen: true,
      onSelect: () => onChange(on ? withoutChip(filters, `kind:${kind}`) : { ...filters, kinds: [...(filters.kinds ?? []), kind] }),
    };
  });
  const dateEntries: MenuEntry[] = MODIFIED_RANGES.map((range) => ({
    id: `date-${range}`,
    label: MODIFIED_LABELS[range],
    checked: (filters.modified ?? 'any') === range,
    onSelect: () => onChange(range === 'any' ? withoutChip(filters, 'time') : { ...filters, modified: range }),
  }));
  const ordered = [...people].sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : a.name.localeCompare(b.name)));
  const whoEntries: MenuEntry[] = ordered.map((person) => {
    const on = filters.people?.includes(person.id) === true;
    return {
      id: `who-${person.id}`,
      label: person.id === me ? `${person.name} (you)` : person.name,
      checked: on,
      keepOpen: true,
      onSelect: () => onChange(on ? withoutChip(filters, `person:${person.id}`) : { ...filters, people: [...(filters.people ?? []), person.id] }),
    };
  });
  const entries = open?.which === 'kind' ? kindEntries : open?.which === 'date' ? dateEntries : whoEntries;

  return (
    <div role="group" aria-label="Filters" className={compact ? 'flex h-12 pointer-coarse:h-14 flex-none items-center gap-1.5 overflow-x-auto border-b border-[var(--line)] px-3 [scrollbar-width:none]' : 'flex h-11 flex-none items-center gap-1 border-b border-[var(--line)] px-3'}>
      <Pill label="Kind" on={Boolean(filters.kinds?.length)} onOpen={(anchor) => setOpen({ which: 'kind', anchor })} />
      <Pill label="Date" on={Boolean(filters.modified && filters.modified !== 'any')} onOpen={(anchor) => setOpen({ which: 'date', anchor })} />
      <Pill label={compact ? "Who" : "Who changed it"} on={Boolean(filters.people?.length)} onOpen={(anchor) => setOpen({ which: 'who', anchor })} />
      {open ? (
        <FloatingPanel anchor={open.anchor} onClose={close} label="Filter" role="menu">
          <MenuList entries={entries} onDone={close} />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
