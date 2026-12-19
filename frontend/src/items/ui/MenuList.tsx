/**
 * @file MenuList.tsx
 * @description The list of actions inside a floating menu, in one grammar everywhere: an optional row of quick icon actions on top (entries flagged `quick`), then grouped items with right-aligned mono shortcuts, a color row of the ten hues where an entry carries `swatches`, and destructive items last in the coral ink. Arrow keys, Home and End move through everything; a check mark marks the current choice, and a checkbox each option of a list where several can be on (`multi`, which leaves the menu open).
 * Based on planneer@a73f6b2:frontend/src/hooks/usePageContextMenu.tsx (the menu rendering)
 *
 * Two rows exist for the Sort menu: a segmented control (`segments`: two or three options on one row, one pressed) and a switch row (`toggle`).
 *
 * Used by: the item context menu and row menu, the sort and view menus, the filter chips.
 */
import { Fragment, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight } from '@/items/icons/lucide';
import { HUES, hueVar, type HueName } from '@frameer/lib/hues';
import type { ItemType } from '@/generated/itemTypes';
import { ItemName } from './ItemName';

export interface MenuEntry {
  id: string;
  label: string;
  /** Set when the label is an item's name, so its extension is drawn dimmed. */
  nameType?: ItemType;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Delete and other actions that lose something. */
  danger?: boolean;
  /** A line above this entry. */
  divider?: boolean;
  /** Marks the current choice in a list of options. */
  checked?: boolean;
  /** Right-aligned quiet text (a shortcut). */
  hint?: string;
  /** A quiet label above this entry (the start of a group of options). */
  heading?: string;
  /** Leave the menu open after the entry ran (a list of options that can be switched on together). */
  keepOpen?: boolean;
  /** One of several options that can be on together (a filter): drawn with a checkbox, `checked` says whether it is on, and the menu stays open. */
  multi?: boolean;
  /** Drawn in the top row of quick icon actions (label under the icon) instead of the list. */
  quick?: boolean;
  /** Turns the entry into a "More ›" row: selecting it shows these entries in place of the list, with a back row on top. */
  submenu?: readonly MenuEntry[];
  /** Turns the entry into a segmented control: the options on one row, the one named by `value` pressed. The label names the group. */
  segments?: { value: string; options: ReadonlyArray<{ id: string; label: string; /** The spoken name when the label is short (a weekday's letter). */ name?: string }>; onPick: (id: string) => void };
  /** Turns the entry into a switch row: the label and a switch showing `on`. Selecting it runs `onSelect` and leaves the menu open. */
  toggle?: { on: boolean };
  /** Turns the entry into a color row: the label and the ten hues as swatches. `value` is the stored color; picking the chosen one again clears it. */
  swatches?: { value: string; onPick: (hue: HueName | '') => void };
}

interface MenuListProps {
  entries: readonly MenuEntry[];
  /** Called after an entry ran, to close the menu. */
  onDone: () => void;
}

export function MenuList({ entries, onDone }: MenuListProps) {
  const [drilled, setDrilled] = useState<MenuEntry | null>(null);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)'));
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  };

  if (drilled?.submenu) {
    return (
      <div role="none" className="flex flex-col">
        <button
          type="button"
          role="menuitem"
          // The back row takes the focus so the keyboard stays inside the menu after the list is swapped.
          autoFocus
          onClick={() => setDrilled(null)}
          className="flex h-[30px] w-full items-center gap-2 rounded-[var(--radius-glyph)] px-2 text-left text-[13px] font-semibold text-[var(--ink)] outline-none pointer-coarse:h-11 hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <ChevronLeft className="h-4 w-4 flex-shrink-0 text-[var(--ink-2)]" strokeWidth={1.8} aria-hidden="true" />
          {drilled.label}
        </button>
        <div role="separator" className="mx-1.5 my-[3px] h-px bg-[var(--line)]" />
        <MenuList entries={drilled.submenu} onDone={onDone} />
      </div>
    );
  }

  const quick = entries.filter((entry) => entry.quick);
  const rest = entries.filter((entry) => !entry.quick);
  const anyIcon = rest.some((entry) => entry.icon !== undefined);

  return (
    // The panel around it is the `menu`; this wrapper only handles keys.
    <div role="none" onKeyDown={onKeyDown} className="flex flex-col">
      {quick.length > 0 ? (
        <div role="none" style={{ gridTemplateColumns: `repeat(${quick.length}, minmax(0, 1fr))` }} className="mb-1 grid gap-0.5 border-b border-[var(--line)] pb-1">
          {quick.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              title={entry.hint ? `${entry.label} (${entry.hint})` : undefined}
              data-motion={entry.id.replace(/^quick-/, '')}
              onClick={() => {
                entry.onSelect();
                if (!entry.keepOpen) onDone();
              }}
              className="flex flex-col items-center gap-1 rounded-[var(--radius-tree)] px-1 py-1.5 text-[10.5px] font-medium text-[var(--ink)] outline-none focus-visible:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] enabled:hover:bg-[var(--hover)] disabled:opacity-45"
            >
              <span className="flex h-[18px] w-[18px] items-center justify-center text-[var(--ink-2)]" aria-hidden="true">
                {entry.icon}
              </span>
              <span className="max-w-full truncate">{entry.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      {rest.map((entry) => (
        <Fragment key={entry.id}>
          {entry.divider ? <div role="separator" className="mx-1.5 my-[3px] h-px bg-[var(--line)]" /> : null}
          {entry.heading ? <p role="presentation" className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{entry.heading}</p> : null}
          {entry.swatches ? (
            <div role="group" aria-label={entry.label} className="flex min-h-[30px] items-center gap-2 px-2 text-[12.5px] text-[var(--ink-2)] pointer-coarse:flex-wrap pointer-coarse:py-1">
              <span className="flex-1 pointer-coarse:basis-full">{entry.label}</span>
              {/* A thumb: two rows of five targets, each 44 px high with the dot drawn smaller inside. */}
              <span className="flex gap-1 pointer-coarse:grid pointer-coarse:w-full pointer-coarse:grid-cols-5 pointer-coarse:gap-y-0.5">
                {HUES.map((hue) => {
                  const on = entry.swatches?.value === hue.name;
                  return (
                    <button
                      key={hue.name}
                      type="button"
                      role="menuitemradio"
                      aria-checked={on}
                      aria-label={`Color ${hue.label}`}
                      title={hue.label}
                      onClick={() => {
                        entry.swatches?.onPick(on ? '' : hue.name);
                        onDone();
                      }}
                      className="flex items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 pointer-coarse:h-11 pointer-coarse:w-full"
                    >
                      <span
                        aria-hidden="true"
                        style={{ background: hueVar(hue.name, 'fill'), boxShadow: `inset 0 0 0 1.5px ${hueVar(hue.name, 'stroke')}${on ? `, 0 0 0 2px var(--paper), 0 0 0 3.5px var(--ink)` : ''}` }}
                        className="h-3.5 w-3.5 rounded-full pointer-coarse:h-6 pointer-coarse:w-6"
                      />
                    </button>
                  );
                })}
              </span>
            </div>
          ) : entry.segments ? (
            <div role="group" aria-label={entry.label} className="mx-1 my-1 flex gap-0.5 rounded-[var(--radius-tab)] bg-[var(--paper-3)] p-0.5">
              {entry.segments.options.map((option) => {
                const on = entry.segments?.value === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={on}
                    aria-label={option.name}
                    title={option.name}
                    onClick={() => entry.segments?.onPick(option.id)}
                    className={`h-7 min-w-0 flex-1 truncate rounded-[calc(var(--radius-tab)-2px)] px-2 text-[12.5px] font-medium outline-none pointer-coarse:h-10 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                      on ? 'bg-[var(--paper)] text-[var(--coral-ink)] shadow-[var(--shadow-pill)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          ) : entry.toggle ? (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={entry.toggle.on}
              onClick={entry.onSelect}
              className="flex h-[30px] w-full items-center gap-2 rounded-[var(--radius-glyph)] px-2 text-left text-[13px] font-medium text-[var(--ink)] outline-none pointer-coarse:h-11 hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              <span aria-hidden="true" className={`relative h-[18px] w-[30px] flex-shrink-0 rounded-full transition-colors ${entry.toggle.on ? 'bg-[var(--coral)]' : 'bg-[var(--line-2)]'}`}>
                <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-[var(--paper)] shadow-[var(--shadow-pill)] transition-[left] ${entry.toggle.on ? 'left-[14px]' : 'left-[2px]'}`} />
              </span>
            </button>
          ) : (
            <button
              type="button"
              role={entry.multi ? 'menuitemcheckbox' : entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={entry.multi ? entry.checked === true : entry.checked}
              disabled={entry.disabled}
              aria-haspopup={entry.submenu ? 'menu' : undefined}
              onClick={() => {
                if (entry.submenu) {
                  setDrilled(entry);
                  return;
                }
                entry.onSelect();
                if (!entry.keepOpen && !entry.multi) onDone();
              }}
              className={`flex h-[30px] w-full items-center gap-2 rounded-[var(--radius-glyph)] px-2 text-left text-[13px] font-medium outline-none pointer-coarse:h-11 focus-visible:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] enabled:hover:bg-[var(--hover)] disabled:opacity-45 ${
                entry.danger ? 'text-[var(--coral-ink)]' : 'text-[var(--ink)]'
              }`}
            >
              {/* A menu with no icons at all (Repeat, Sort) keeps no empty gutter; a mixed menu keeps it so the labels line up. */}
              {anyIcon ? (
                <span className="flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center text-[var(--ink-2)]" aria-hidden="true">
                  {entry.icon}
                </span>
              ) : null}
              {entry.nameType ? <ItemName name={entry.label} type={entry.nameType} className="min-w-0 flex-1" /> : <span className="min-w-0 flex-1 truncate">{entry.label}</span>}
              {entry.multi ? (
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-md border-2 ${
                    entry.checked ? 'border-[var(--color-control-checked-border)] bg-[var(--color-control-checked-bg)] text-[var(--color-control-checked-fg)]' : 'border-[var(--color-control-unchecked-border)] bg-[var(--color-control-unchecked-bg)]'
                  }`}
                >
                  {entry.checked ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
                </span>
              ) : entry.checked ? (
                <Check className="h-4 w-4 flex-shrink-0 text-[var(--coral)]" strokeWidth={1.8} aria-hidden="true" />
              ) : null}
              {entry.submenu ? <ChevronRight className="h-4 w-4 flex-shrink-0 text-[var(--ink-2)]" strokeWidth={1.8} aria-hidden="true" /> : null}
              {entry.hint ? <span className="flex-shrink-0 font-mono pointer-coarse:hidden text-[10.5px] font-normal text-[var(--ink-2)]">{entry.hint}</span> : null}
            </button>
          )}
        </Fragment>
      ))}
    </div>
  );
}
