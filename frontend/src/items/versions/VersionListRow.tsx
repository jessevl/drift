/**
 * @file VersionListRow.tsx
 * @description One row of the full Versions page: the clock time, who made it and a quiet detail, the label as a chip, "Current" on the newest; Preview and Restore fade in on hover or focus; selecting the row opens its own card below (a label field and the version's actions). Shared by the file history (a version number, size change and a checkbox to pick two) and the page history, which pass their own card body and actions.
 * Used by: VersionsTab and PageVersionsTab, in their embedded (full page) layout.
 */
import { useState, type ReactNode } from 'react';
import { Eye, GitCompare, RotateCcw } from '@/items/icons/lucide';

const HOVER_ACTION =
  'flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

interface RowProps {
  testId: string;
  /** The element id, for scrolling a version into view. */
  rowId?: string | undefined;
  kind?: string | undefined;
  /** "09:12": the day is the heading above. A row with a `heading` shows it in `detail` instead. */
  time: string;
  /** Who made it, with a quiet detail ("You · 47 KB"). */
  detail: string;
  label: string;
  current: boolean;
  selected: boolean;
  /** A search or the activity timeline pointed at this version. */
  focused?: boolean;
  onSelect: () => void;
  /** The names of the two hover actions (screen readers read these, not "Preview"). Absent on the current version. */
  preview?: { label: string; onClick: () => void } | undefined;
  compare?: { label: string; onClick: () => void } | undefined;
  restore?: { label: string; onClick: () => void } | undefined;
  /** "Version 3": what tells the rows apart (the file history). */
  heading?: string | undefined;
  /** A third quiet line, "119 B · +12 B". */
  meta?: string | undefined;
  /** The exact date and time, shown on pointing at the clock. */
  exact?: string | undefined;
  /** A way to pick the version for a comparison: a checkbox before the clock. */
  pick?: { label: string; checked: boolean; onChange: () => void } | undefined;
  /** The selected card's content. */
  children?: ReactNode;
}

export function VersionListRow({ testId, rowId, kind, time, detail, label, current, selected, focused = false, onSelect, preview, compare, restore, heading, meta, exact, pick, children }: RowProps) {
  const actionCount = [preview, compare, restore].filter(Boolean).length;
  const hasActions = actionCount > 0;
  return (
    <li id={rowId} data-testid={testId} data-version-kind={kind} aria-current={current ? 'true' : undefined} className="group relative">
      <button
        type="button"
        aria-expanded={selected}
        onClick={onSelect}
        className={`flex min-h-11 w-full items-center gap-2.5 rounded-[var(--radius-glyph)] px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${hasActions ? (actionCount > 1 ? 'pr-[104px]' : 'pr-[72px]') : ''} ${pick ? 'pl-10' : ''} ${
          selected ? 'bg-[var(--coral-soft)]' : focused ? 'bg-[var(--hover)] ring-1 ring-[var(--coral-line)]' : 'hover:bg-[var(--hover)]'
        }`}
      >
        {heading ? null : (
          <span data-testid="page-version-time" title={exact} className={`w-11 flex-none text-sm font-semibold ${selected ? 'text-[var(--coral-ink)]' : 'text-[var(--ink)]'}`}>
            {time}
          </span>
        )}
        <span className="min-w-0 flex-1">
          {heading ? <span className="block text-[13px] font-semibold text-[var(--ink)]">{heading}</span> : null}
          {/* "Current" sits above the detail, not beside it: beside it the narrow pane cut the name and the size. */}
          {current ? <span className="mb-0.5 inline-block rounded-full border border-[var(--coral-line)] bg-[var(--coral-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--coral-ink)]">Current</span> : null}
          <span className="block break-words text-[12.5px] text-[var(--ink-2)]" title={heading ? exact : detail}>{detail}</span>
          {meta ? <span className="block text-[12px] tabular-nums text-[var(--ink-2)]">{meta}</span> : null}
          {/* The whole name, wrapped in the narrow panel: a cut-off name hid which version this is. */}
          {label ? <span className="mt-0.5 block w-fit max-w-full rounded-[var(--radius-tree)] bg-[var(--paper-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] [overflow-wrap:anywhere]" title={`${label} · kept`}>{label}</span> : null}
        </span>
      </button>
      {pick ? (
        <label className="absolute left-0 top-0 flex h-11 w-10 cursor-pointer items-center justify-center">
          <input type="checkbox" aria-label={pick.label} checked={pick.checked} onChange={pick.onChange} className="h-4 w-4 cursor-pointer accent-[var(--coral)]" />
        </label>
      ) : null}
      {hasActions ? (
        <span className="absolute right-1.5 top-2 flex gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
          {preview ? (
            <button type="button" aria-label={preview.label} title="Preview" onClick={preview.onClick} className={HOVER_ACTION}>
              <Eye className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            </button>
          ) : null}
          {compare ? (
            <button type="button" aria-label={compare.label} title="Compare with current" onClick={compare.onClick} className={HOVER_ACTION}>
              <GitCompare className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            </button>
          ) : null}
          {restore ? (
            <button type="button" aria-label={restore.label} title="Restore" onClick={restore.onClick} className={HOVER_ACTION}>
              <RotateCcw className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            </button>
          ) : null}
        </span>
      ) : null}
      {selected ? (
        <div data-testid="version-card" className="mx-1 mb-1.5 mt-0.5 flex flex-col gap-2.5 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper-2)] p-3">
          {children}
        </div>
      ) : null}
    </li>
  );
}

/** The label of a version as a field: commits on Enter or blur, Escape puts the old text back. */
export function VersionLabelField({ ariaLabel, value, placeholder, onCommit }: { ariaLabel: string; value: string; placeholder: string; onCommit: (label: string) => void }) {
  const [draft, setDraft] = useState(value);
  const commit = () => {
    if (draft.trim() !== value) onCommit(draft.trim());
  };
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-2)]">
      Label
      <input
        aria-label={ariaLabel}
        value={draft}
        maxLength={200}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape') setDraft(value);
        }}
        className="h-8 min-w-0 flex-1 rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      />
    </label>
  );
}
