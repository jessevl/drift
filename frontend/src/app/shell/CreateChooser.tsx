/**
 * @file CreateChooser.tsx
 * @description What the + offers, where first and then what: the places (Inside this page, Next to it or Here, recent places, Choose…), the view's main thing as one wide coral button that names the place ("New page · inside Recipes"), and everything else as tiles with the type's glass icon. One tap on a tile makes it in the chosen place.
 * The main button takes the focus when the chooser opens (`data-autofocus`, FloatingPanel), so "+" then Enter makes it where the chooser starts; the places are a Tab away.
 * Two layouts of the same parts: `sheet` (the phone's bottom sheet: places as a row of chips, four tiles a row, the "hold + to add again" line) and `panel` (the desktop's add menu: places as a list on the left, tiles on the right).
 * Used by: CreateSheet (phone) and the docked bar's add menu (desktop).
 */
import { createElement, type ReactNode } from 'react';
import { ChevronRight, HardDrive, Repeat } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { entryIcon, newLabelOf, type CreateMenuEntry } from './createActions';
import type { CreatePlace } from './createPlaces';

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
/** The selected look of the kit: coral-soft fill, coral-ink text, a coral-line ring. */
const CHOSEN = 'bg-[var(--coral-soft)] text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]';

export interface CreateChooserProps {
  layout: 'sheet' | 'panel';
  places: readonly CreatePlace[];
  chosen: CreatePlace;
  onChoose: (place: CreatePlace) => void;
  /** Opens the place picker. */
  onChooseOther: () => void;
  main: CreateMenuEntry;
  entries: readonly CreateMenuEntry[];
  onRun: (entry: CreateMenuEntry) => void;
  /** "Page in Recipes": what a long press on the + repeats (phone). */
  againHint?: string;
}

function PlaceGlyph({ place, size }: { place: CreatePlace; size: 'sm' | 'md' }) {
  if (place.item) return <ItemGlyph item={place.item} size={size} />;
  return <HardDrive className={size === 'sm' ? 'h-5 w-5 text-[var(--ink-2)]' : 'h-6 w-6 text-[var(--ink-2)]'} strokeWidth={1.7} aria-hidden="true" />;
}

/** A place as a round chip (the sheet's row) or a list row (the panel's column). */
function PlaceButton({ place, on, onClick, layout }: { place: CreatePlace; on: boolean; onClick: () => void; layout: 'sheet' | 'panel' }) {
  const look = on ? CHOSEN : 'text-[var(--ink)] hover:bg-[var(--hover)]';
  if (layout === 'panel') {
    return (
      <button type="button" aria-pressed={on} onClick={onClick} className={`flex min-h-10 w-full items-center gap-2.5 rounded-[var(--radius-tree)] px-2 py-1 text-left ${look} ${FOCUS}`}>
        <PlaceGlyph place={place} size="sm" />
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-[13.5px] font-medium">{place.label}</span>
          <span className={`truncate text-[11.5px] ${on ? '' : 'text-[var(--ink-2)]'}`}>{place.detail}</span>
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-12 flex-none items-center gap-2 rounded-full pl-2 pr-4 text-left ${on ? CHOSEN : 'bg-[var(--paper-2)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--line)]'} ${FOCUS}`}
    >
      <PlaceGlyph place={place} size="sm" />
      <span className="flex flex-col leading-tight">
        <span className="max-w-[160px] truncate text-[14px] font-semibold">{place.label}</span>
        <span className={`max-w-[160px] truncate text-[11.5px] ${on ? '' : 'text-[var(--ink-2)]'}`}>{place.detail}</span>
      </span>
    </button>
  );
}

function ChooseOther({ onClick, layout }: { onClick: () => void; layout: 'sheet' | 'panel' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        layout === 'panel'
          ? `flex min-h-10 w-full items-center gap-2.5 rounded-[var(--radius-tree)] px-2 text-left text-[13.5px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] ${FOCUS}`
          : `flex h-12 flex-none items-center gap-1.5 rounded-full bg-[var(--paper-2)] px-4 text-[14px] font-semibold text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--line)] ${FOCUS}`
      }
    >
      Choose…
      <ChevronRight className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}

/** The entry's glass icon, as rows and tiles draw it. */
function EntryGlyph({ entry, className }: { entry: CreateMenuEntry; className: string }) {
  return createElement(entryIcon(entry), { className, 'aria-hidden': true });
}

function MainButton({ entry, where, onRun, compact }: { entry: CreateMenuEntry; where: string; onRun: () => void; compact: boolean }) {
  return (
    <button
      type="button"
      onClick={onRun}
      disabled={entry.disabled}
      // The panel opens with the focus here, so "+" then Enter makes the main thing in the place already chosen.
      data-autofocus=""
      data-testid="create-main"
      className={`flex w-full items-center gap-3 rounded-[var(--radius-list)] bg-[var(--coral-strong)] text-left text-[var(--color-button-primary-text)] shadow-[var(--shadow-fab)] hover:brightness-105 disabled:opacity-50 ${compact ? 'min-h-12 px-2.5 py-1.5' : 'min-h-16 px-3 py-2'} ${FOCUS}`}
    >
      <span className={`flex flex-none items-center justify-center ${compact ? 'h-9 w-9' : 'h-11 w-11'}`}>
        <EntryGlyph entry={entry} className={compact ? 'h-8 w-8' : 'h-10 w-10'} />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className={`font-semibold ${compact ? 'text-[14px]' : 'text-[16px]'}`}>{newLabelOf(entry)}</span>
        <span className="truncate text-[12.5px] opacity-90">{where}</span>
      </span>
    </button>
  );
}

function Tile({ entry, onRun, compact }: { entry: CreateMenuEntry; onRun: () => void; compact: boolean }) {
  return (
    <button
      type="button"
      onClick={onRun}
      disabled={entry.disabled}
      title={entry.hint}
      className={`flex flex-col items-center gap-1.5 rounded-[var(--radius-list)] px-1 text-center text-[var(--ink)] enabled:hover:bg-[var(--hover)] disabled:opacity-45 ${compact ? 'py-2' : 'min-h-[84px] py-2'} ${FOCUS}`}
    >
      {/* The glass icon stands bare: it carries its own colour and depth, a tile behind it only boxed it in. */}
      <span className={`flex items-center justify-center ${compact ? 'h-10 w-10' : 'h-[52px] w-[52px]'}`} aria-hidden="true">
        <EntryGlyph entry={entry} className={compact ? 'h-9 w-9' : 'h-11 w-11'} />
      </span>
      <span className={`max-w-full leading-tight ${compact ? 'text-[11.5px]' : 'text-[12.5px]'} font-medium`}>{entry.label}</span>
    </button>
  );
}

function Section({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={`flex flex-col gap-2 ${className}`}>
      <h3 className={KICKER}>{title}</h3>
      {children}
    </section>
  );
}

/** In place of the tiles when the place is a page: a page holds only pages. */
function OnlyPagesNote() {
  return <p className="px-1 text-[13px] text-[var(--ink-2)]">A page holds only pages. For anything else, choose Next to it.</p>;
}

/** The add menu's groups, in order: what each tile makes decides where it sits. */
const TILE_GROUPS: ReadonlyArray<{ title: string; has: (entry: CreateMenuEntry) => boolean }> = [
  { title: 'Or add', has: (entry) => !entry.type.startsWith('office-') && !entry.type.startsWith('upload') },
  { title: 'Office files', has: (entry) => entry.type.startsWith('office-') },
  { title: 'Upload', has: (entry) => entry.type.startsWith('upload') },
];

export function CreateChooser({ layout, places, chosen, onChoose, onChooseOther, main, entries, onRun, againHint }: CreateChooserProps) {
  const placeButtons = places.map((place) => <PlaceButton key={place.key} place={place} on={place.key === chosen.key} onClick={() => onChoose(place)} layout={layout} />);
  const compact = layout === 'panel';
  // Three titled groups: the types, the office documents, the uploads. A group with no tile is not drawn.
  const groups = TILE_GROUPS.map(({ title, has }) => ({ title, tiles: entries.filter(has).map((entry) => <Tile key={entry.id} entry={entry} onRun={() => onRun(entry)} compact={compact} />) })).filter((group) => group.tiles.length > 0);
  const sections = groups.map((group) => (
    <Section key={group.title} title={group.title}>
      <div className={compact ? 'grid grid-cols-4 gap-1' : 'grid grid-cols-4 gap-x-1 gap-y-0.5'}>{group.tiles}</div>
    </Section>
  ));

  if (layout === 'panel') {
    return (
      <div className="grid w-[560px] grid-cols-[200px_minmax(0,1fr)]" data-testid="create-panel">
        <Section title="Where" className="border-r border-[var(--line)] p-2.5">
          <div className="flex flex-col gap-0.5">
            {placeButtons}
            <ChooseOther onClick={onChooseOther} layout="panel" />
          </div>
        </Section>
        <div className="flex flex-col gap-3 p-3">
          <MainButton entry={main} where={chosen.where} onRun={() => onRun(main)} compact />
          {sections.length > 0 ? sections : <OnlyPagesNote />}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="create-sheet">
      <Section title="Where">
        {/* The chips scroll sideways; the negative margin lets them run to the sheet's edge. */}
        <div className="-mx-[18px] flex gap-2 overflow-x-auto px-[18px] pb-0.5 [scrollbar-width:none]">
          {placeButtons}
          <ChooseOther onClick={onChooseOther} layout="sheet" />
        </div>
      </Section>
      <MainButton entry={main} where={chosen.where} onRun={() => onRun(main)} compact={false} />
      {sections.length > 0 ? sections : <OnlyPagesNote />}
      {againHint ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--ink-2)]">
          <Repeat className="h-4 w-4 flex-none" strokeWidth={1.7} aria-hidden="true" />
          <span>
            Hold + to add again: <span className="font-medium text-[var(--ink)]">{againHint}</span>
          </span>
        </p>
      ) : null}
    </div>
  );
}
