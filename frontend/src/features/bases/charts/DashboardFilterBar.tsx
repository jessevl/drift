/**
 * @file DashboardFilterBar.tsx
 * @description The dashboard's shared filter bar: one chip per condition ("Status is Open", with a remove button) and, while the layout is being edited, an "Add filter" button; on a chip or the button the full filter editor opens in a popover. With no filter set and no editing it draws nothing. The filter applies to every chart and grid slice that opts in; editors save it with the view, readers change it for their own session only.
 * Used by: the dashboard view.
 */
import { useState } from 'react';
import { Filter, X } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import type { BaseDoc, FilterNode } from '@/items/bases/types';
import { FilterPanel } from '../panels/FilterPanel';
import { barChips, chipText } from './dashboardBlocks';

interface Props {
  doc: BaseDoc;
  filter: FilterNode;
  onChange: (next: FilterNode) => void;
  /** Whether a change is saved with the view (editors) or only kept for this visit. */
  saved: boolean;
  /** The layout is being edited: the "Add filter" button shows. Otherwise only the chips of a filter that is set (the dashboard reads clean). */
  editing: boolean;
}

export function DashboardFilterBar({ doc, filter, onChange, saved, editing }: Props) {
  const [panel, setPanel] = useState<PanelAnchor | null>(null);
  const chips = barChips(filter);
  const withoutChip = (i: number): FilterNode => ({ all: chips.filter((_, j) => j !== i) });

  if (!editing && chips.length === 0) return null;

  return (
    <div role="group" aria-label="Dashboard filters" data-testid="dashboard-filter-bar" className="mb-3 flex flex-wrap items-center gap-1.5">
      {editing ? (
      <button
        type="button"
        aria-haspopup="dialog"
        data-testid="dashboard-filter-button"
        onClick={(e) => setPanel(anchorOf(e.currentTarget))}
        className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        <Filter className="h-4 w-4" aria-hidden="true" />
        {chips.length === 0 ? 'Add filter' : 'Filter'}
      </button>
      ) : null}
      {chips.map((c, i) => (
        <span key={i} data-testid="dashboard-filter-chip" className="flex h-7 items-center gap-0.5 rounded-full border border-[var(--line-2)] bg-[var(--paper)] pr-0.5 pl-2.5 text-[12.5px] text-[var(--ink)]">
          <button type="button" onClick={(e) => setPanel(anchorOf(e.currentTarget))} className="max-w-[260px] truncate rounded-full focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            {chipText(doc, c)}
          </button>
          <button type="button" aria-label={`Remove filter ${chipText(doc, c)}`} onClick={() => onChange(withoutChip(i))} className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      {chips.length > 0 && !saved ? <span className="text-xs text-[var(--ink-2)]">Only for you, until you leave</span> : null}
      {panel ? (
        <FloatingPanel anchor={panel} onClose={() => setPanel(null)} label="Dashboard filter">
          <FilterPanel doc={doc} filter={filter} onChange={onChange} />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
