/**
 * @file SubpagesHeader.tsx
 * @description The head of a page folder's subpage list: "Subpages · N" with the "Hidden in sidebar" pill and Add subpage, then the tools row: a search field, the Sort, Group and Filter pills and the button that hides the subpages in the Pages tree. Below it, the filter chips (Tags, Modified, People) while the Filter pill is open or a filter is on.
 *
 * Search text is state of the view and never saved; sort, grouping, filters and the hidden flag go to the folder's view settings (`onChange`). On a phone the pills are icon-only, so the row never overflows.
 * Used by: ChildrenView.
 */
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { Plus, X } from '@/items/icons/lucide';
import type { Item, ViewSettings } from '@/items/types';
import { activeFilterCount, type ItemFilters, type ResolvedView } from '@/items/viewSettings';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { HiddenSubpagesGlyph } from '@/items/ui/HiddenSubpagesGlyph';
import { MenuList } from '@/items/ui/MenuList';
import { FilterChips } from './ContainerToolbar';
import { SUBPAGE_GROUP_LABELS, isManualSort, readSubpageGroup, subpageGroupEntries, subpageSortEntries, subpageSortLabel } from './subpageTools';

interface SubpagesHeaderProps {
  count: number;
  view: ResolvedView;
  onChange: (patch: Partial<ViewSettings>) => void;
  /** Every subpage of the folder, for the values the filter chips offer. */
  all: readonly Item[];
  search: string;
  onSearch: (text: string) => void;
  onAdd?: () => void;
}

const PILL = 'flex h-11 flex-none items-center justify-center gap-1.5 rounded-[var(--radius-tab)] border px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:h-9 max-md:flex-1 max-md:px-0';
const QUIET = 'border-[var(--line-2)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]';
/** A pill that is on (a sort, grouping or filter is set): filled quietly, never coral. */
const ON = 'border-[var(--line-2)] bg-[var(--paper-3)] text-[var(--ink)] hover:bg-[var(--hover)]';

function ToolPill({ line, label, name, on, open, onClick }: { line: LineName; label: string; name: string; on: boolean; open?: boolean; onClick: (anchor: PanelAnchor) => void }) {
  return (
    <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={name} title={name} onClick={(event) => onClick(anchorOf(event.currentTarget))} className={`${PILL} ${on ? ON : QUIET}`}>
      <LineIcon name={line} size={16} inherit />
      <span className="max-md:hidden">{label}</span>
    </button>
  );
}

/** The quiet pill that says the subpages are not in the sidebar, here and in the tree row. */
function HiddenPill({ children }: { children?: ReactNode }) {
  return (
    <span data-testid="hidden-pill" className="inline-flex h-6 items-center gap-1.5 rounded-full border border-[var(--line-2)] bg-[var(--paper-3)] px-2 text-[11.5px] font-medium text-[var(--ink-2)]">
      <HiddenSubpagesGlyph size={13} />
      {children}
    </span>
  );
}

export function SubpagesHeader({ count, view, onChange, all, search, onSearch, onAdd }: SubpagesHeaderProps) {
  const [panel, setPanel] = useState<{ kind: 'sort' | 'group'; anchor: PanelAnchor } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = activeFilterCount(view.filters);
  const groupBy = readSubpageGroup(view.groupBy);
  const hidden = view.hideSubpagesInTree;
  const hideName = hidden ? 'Show subpages in sidebar' : 'Hide subpages in sidebar';

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && search !== '') {
      event.preventDefault();
      event.stopPropagation();
      onSearch('');
    }
  };
  const setFilters = (filters: ItemFilters) => onChange({ filters });

  return (
    <div className="mb-2 mt-2 flex flex-col gap-2 px-1.5">
      <div className="flex min-h-7 items-center gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">Subpages</h2>
        <span className="rounded-full border border-[var(--line-2)] px-1.5 text-[11px] tabular-nums text-[var(--ink-2)]">{count}</span>
        {hidden ? <HiddenPill>Hidden in sidebar</HiddenPill> : null}
        {onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            aria-label="Add subpage"
            className="ml-auto flex h-7 items-center justify-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] max-md:h-11 max-md:w-11"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
            <span className="max-md:hidden">Add subpage</span>
          </button>
        ) : null}
      </div>
      <div role="toolbar" aria-label="Subpage tools" className="flex flex-wrap items-center gap-1.5 md:flex-nowrap">
        <label className="relative flex min-w-0 basis-full items-center md:flex-1 md:basis-0">
          <LineIcon name="search" size={16} inherit className="pointer-events-none absolute left-3 text-[var(--ink-3)]" />
          <input
            type="text"
            role="searchbox"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Search subpages"
            aria-label="Search subpages"
            autoComplete="off"
            className="h-11 w-full min-w-0 rounded-full border border-[var(--line-2)] bg-transparent pl-9 pr-9 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:h-9"
          />
          {search !== '' ? (
            <button type="button" aria-label="Clear search" onClick={() => onSearch('')} className="absolute right-1.5 flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              <X className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
            </button>
          ) : null}
        </label>
        <ToolPill line="sort" label={isManualSort(view.sort) ? 'Sort' : subpageSortLabel(view.sort)} name={`Sort: ${subpageSortLabel(view.sort)}`} on={!isManualSort(view.sort)} open={panel?.kind === 'sort'} onClick={(anchor) => setPanel({ kind: 'sort', anchor })} />
        <ToolPill line="group" label={groupBy === 'none' ? 'Group' : SUBPAGE_GROUP_LABELS[groupBy]} name={`Group: ${SUBPAGE_GROUP_LABELS[groupBy]}`} on={groupBy !== 'none'} open={panel?.kind === 'group'} onClick={(anchor) => setPanel({ kind: 'group', anchor })} />
        <button type="button" aria-pressed={filtersOpen || filterCount > 0} aria-label="Filter" title="Filter" onClick={() => setFiltersOpen((open) => !open)} className={`${PILL} ${filtersOpen || filterCount > 0 ? ON : QUIET}`}>
          <LineIcon name="filter" size={16} inherit />
          <span className="max-md:hidden">Filter{filterCount > 0 ? ` · ${filterCount}` : ''}</span>
        </button>
        <button
          type="button"
          aria-pressed={hidden}
          aria-label={hideName}
          title={hideName}
          onClick={() => onChange({ hideSubpagesInTree: !hidden })}
          className={`${PILL} md:w-9 md:!px-0 ${hidden ? ON : QUIET}`}
        >
          <HiddenSubpagesGlyph size={16} />
        </button>
      </div>
      {filtersOpen || filterCount > 0 ? <FilterChips items={all} filters={view.filters} onChange={setFilters} only={['tags', 'modified', 'people']} /> : null}
      {panel ? (
        <FloatingPanel anchor={panel.anchor} onClose={() => setPanel(null)} label={panel.kind === 'sort' ? 'Sort by' : 'Group by'} role="menu">
          <MenuList entries={panel.kind === 'sort' ? subpageSortEntries(view.sort, onChange) : subpageGroupEntries(groupBy, onChange)} onDone={() => setPanel(null)} />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
