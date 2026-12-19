/**
 * @file PaletteChrome.tsx
 * @description The frame of the command palette around its results: the search row (filter chips that can be removed, the field, the folder scope chip), the scope tabs with their counts, and the footer that names the keys (↵ Open, ⌘↵ New tab, ⌥1… the Photos scope's filters, ⇧↵ Show all, ⌘S Save as smart folder).
 *
 * Used by: the command palette.
 */
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { Search, X } from '@/items/icons/lucide';
import { hueChipStyle, type HueName } from '@frameer/lib/hues';
import type { FilterChip } from './queryFilters';
import { SCOPES, type PaletteScope } from './paletteEntries';

const CHIP_HUE: Record<FilterChip['tone'], HueName> = { kind: 'red', person: 'blue', time: 'orange' };
// Key names mean nothing on a touch screen: there the footer keeps its two actions and drops the key caps and the hints.
// Key hints mean nothing on a touch screen: hidden where the pointer is coarse or nothing hovers.
const TOUCH_HIDDEN = 'pointer-coarse:hidden [@media(hover:none)]:hidden';
const KEY = `font-mono font-medium ${TOUCH_HIDDEN}`;

interface InputRowProps {
  inputRef: RefObject<HTMLInputElement | null>;
  listId: string;
  activeId: string | undefined;
  text: string;
  chips: readonly FilterChip[];
  placeholder: string;
  /** The folder the palette was opened from, or null. */
  folderName: string | null;
  /** Whether the search is limited to that folder (off at first: the palette opens on the whole workspace). */
  folderOn: boolean;
  onText: (value: string) => void;
  onRemoveChip: (key: string) => void;
  onFolder: (on: boolean) => void;
}

export function PaletteInputRow({ inputRef, listId, activeId, text, chips, placeholder, folderName, folderOn, onText, onRemoveChip, onFolder }: InputRowProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Backspace in an empty field takes the last chip back.
    const last = chips.at(-1);
    if (event.key === 'Backspace' && text === '' && last) {
      event.preventDefault();
      onRemoveChip(last.key);
    }
  };
  return (
    <div className="flex h-[62px] flex-none items-center gap-2 border-b border-[var(--line)] pl-[18px] pr-4">
      <Search className="h-[19px] w-[19px] flex-none text-[var(--ink-2)]" strokeWidth={1.9} aria-hidden="true" />
      {chips.map((chip) => (
        <span key={chip.key} data-testid="filter-chip" style={hueChipStyle(CHIP_HUE[chip.tone])} className="inline-flex h-7 flex-none items-center gap-1.5 rounded-lg py-0 pl-2.5 pr-1.5 text-[13px] font-semibold">
          {chip.label}
          <button type="button" aria-label={`Remove filter ${chip.label}`} onClick={() => onRemoveChip(chip.key)} className="flex h-4 w-4 items-center justify-center rounded-full outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            <X className="h-[11px] w-[11px]" strokeWidth={2.6} aria-hidden="true" />
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        aria-label="Search items and commands"
        value={text}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent pointer-coarse:h-11 text-[17px] text-[var(--ink)] caret-[var(--coral)] outline-none placeholder:text-[var(--ink-2)]"
      />
      {folderName && folderOn ? (
        <span className="flex flex-none items-center gap-1 rounded-full border border-[var(--coral-line)] bg-[var(--coral-soft)] py-0.5 pl-2.5 pr-1 text-xs font-medium text-[var(--coral-ink)]" data-testid="scope-chip">
          Search in {folderName}
          <button type="button" aria-label="Search everywhere" onClick={() => onFolder(false)} className="flex h-5 w-5 items-center justify-center rounded-full outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ) : null}
      {folderName && !folderOn ? (
        <button
          type="button"
          data-testid="scope-chip-off"
          onClick={() => onFolder(true)}
          className="flex-none truncate rounded-full border border-dashed border-[var(--line-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          Search in {folderName}
        </button>
      ) : null}
      <kbd className="pointer-coarse:hidden rounded-md border border-[var(--line-2)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--ink-2)]">Esc</kbd>
    </div>
  );
}

export function PaletteScopes({ scope, counts, onScope, trailing }: { scope: PaletteScope; counts: Record<PaletteScope, number> | null; onScope: (scope: PaletteScope) => void; trailing?: ReactNode }) {
  return (
    <div className="flex h-11 flex-none items-center gap-1 border-b border-[var(--line)] px-3 pointer-coarse:h-14">
      {/* Seven scopes do not fit a phone's width: the tabs scroll sideways there. */}
      <div role="tablist" aria-label="Search scope" className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {SCOPES.map((item) => {
          const on = item.id === scope;
          const count = counts?.[item.id] ?? 0;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={on}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onScope(item.id)}
              className={`inline-flex h-[30px] flex-none items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] outline-none pointer-coarse:h-11 ${on ? 'bg-[var(--active)] font-semibold text-[var(--ink)]' : 'font-medium text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}
            >
              {item.label}
              {count > 0 ? <span className="text-[11.5px] text-[var(--ink-2)]">{count}</span> : null}
            </button>
          );
        })}
      </div>
      <span className="flex-1" />
      {trailing}
    </div>
  );
}

interface FooterProps {
  /** How many results the list holds in all; "Show all" appears only while some are folded away. */
  showAll: { total: number } | null;
  canSave: boolean;
  /** The Photos scope: its filters answer Alt+1, Alt+2, … */
  filterKeys?: boolean;
  onShowAll: () => void;
  onSave: () => void;
}

export function PaletteFooter({ showAll, canSave, filterKeys = false, onShowAll, onSave }: FooterProps) {
  const action = 'flex items-center gap-1 pointer-coarse:h-11 rounded outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
  return (
    <div className={`flex h-[42px] flex-none items-center gap-4 pointer-coarse:h-14 border-t border-[var(--line)] px-4 text-xs text-[var(--ink-2)] ${showAll || canSave ? '' : TOUCH_HIDDEN}`}>
      <span className={TOUCH_HIDDEN}>
        <b className={KEY}>↵</b> Open
      </span>
      <span className={TOUCH_HIDDEN}>
        <b className={KEY}>⌘↵</b> New tab
      </span>
      {filterKeys ? (
        <span className={TOUCH_HIDDEN} data-testid="photo-filter-keys">
          <b className={KEY}>⌥1…</b> Filters
        </span>
      ) : null}
      <span className="flex-1" />
      {showAll ? (
        <button type="button" onClick={onShowAll} className={action}>
          <b className={KEY}>⇧↵</b> Show all {showAll.total}
        </button>
      ) : null}
      {canSave ? (
        <button type="button" onClick={onSave} className={action}>
          <b className={KEY}>⌘S</b> Save as smart folder
        </button>
      ) : null}
    </div>
  );
}
