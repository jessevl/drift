/**
 * @file PhoneView.tsx
 * @description The phone's one way to change how a list looks, the same for files and photos: a quiet View button at the right of the line under the bar, which says what the list is set to ("Modified", "Days") and turns to coral with the filter's name while one is on, and the sheet it opens, made of sections (the layout or grouping as segments, sorting or size, what to show as chips). Every choice applies at once, so the sheet has no Save; Done, the scrim, a swipe down and Escape all put it away.
 * Used by: the drive's list head (PhoneListHead) and the Photos bar (PhotosPhoneBar).
 */
import type { ReactNode } from 'react';
import { Segmented, type SegmentedOption } from '@frameer/components/ui/Segmented';
import { LineIcon } from '@frameer/icons/LineIcon';
import { anchorOf, type PanelAnchor } from './anchor';
import { FloatingPanel } from './FloatingPanel';

interface PhoneViewButtonProps {
  /** What the list is set to, or the filter that is on. */
  label: string;
  /** The spoken detail when the label alone is short ("Modified, newest first"). */
  spoken?: string;
  /** A filter is on: the label names it and is drawn in coral. */
  filtered: boolean;
  open: boolean;
  onOpen: (anchor: PanelAnchor) => void;
}

export function PhoneViewButton({ label, spoken = label, filtered, open, onOpen }: PhoneViewButtonProps) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`View options: ${spoken}`}
      data-testid="phone-view"
      onClick={(event) => onOpen(anchorOf(event.currentTarget))}
      className={`flex h-11 min-w-0 max-w-[60%] flex-none items-center gap-2 rounded-[var(--radius-tab)] px-2.5 text-[13.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${filtered ? 'text-[var(--coral-ink)]' : 'text-[var(--ink)]'}`}
    >
      <span className="truncate">{label}</span>
      <LineIcon name="sliders" size={18} inherit />
    </button>
  );
}

export function PhoneViewSheet({ anchor, onClose, children }: { anchor: PanelAnchor; onClose: () => void; children: ReactNode }) {
  return (
    <FloatingPanel
      sheet
      anchor={anchor}
      onClose={onClose}
      label="View options"
      header={
        <div className="flex h-11 items-center justify-between">
          <h2 className="text-lg font-semibold tracking-[-0.02em]">View</h2>
          <button type="button" onClick={onClose} className="-mr-2.5 h-11 rounded-[var(--radius-tab)] px-2.5 text-[15px] font-semibold text-[var(--coral-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            Done
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">{children}</div>
    </FloatingPanel>
  );
}

/** A titled part of the sheet. */
export function PhoneViewSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-[13px] font-medium text-[var(--ink-2)]">{title}</h3>
      {children}
    </section>
  );
}

/** The sheet's first choice (layout, grouping): segments as wide as the sheet, 44 px to touch. */
export function PhoneViewSegments<T extends string>(props: { label: string; options: ReadonlyArray<SegmentedOption<T>>; value: T; onChange: (id: T) => void }) {
  return <Segmented {...props} className="flex h-[50px] flex-none" />;
}

export interface PhoneViewChoice<T extends string> {
  id: T;
  label: string;
  count?: number;
}

/** What to show, one of a few: chips, the chosen one in coral. */
export function PhoneViewChips<T extends string>({ label, choices, value, onChange }: { label: string; choices: ReadonlyArray<PhoneViewChoice<T>>; value: T; onChange: (id: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {choices.map(({ id, label: name, count }) => {
        const on = id === value;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(id)}
            className={`flex h-11 items-center gap-1.5 rounded-full border px-[15px] text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${on ? 'border-[var(--coral-line)] bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'border-[var(--line-2)] text-[var(--ink)]'}`}
          >
            {name}{' '}
            {count === undefined ? null : <span className="text-[13px] font-normal tabular-nums">{count}</span>}
          </button>
        );
      })}
    </div>
  );
}
