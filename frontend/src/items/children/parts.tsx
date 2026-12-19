/**
 * @file parts.tsx
 * @description The small pieces rows and tiles are made of: the round select checkbox, the name that turns into a text field while it is renamed, the avatar next to a modified date, the star mark, and the `…` menu button.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageRow.tsx and PageCard.tsx
 *
 * Used by: the table, list, grid, cards and board modes.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Check, CircleArrowDown, MoreHorizontal, Star } from '@/items/icons/lucide';
import { renameItem } from '@/items/actions/operations';
import { keepExtension } from './keepExtension';
import { baseName, isNativeType, shownName, splitExtension, type NameContext } from '@/items/registry';
import { ItemName } from '@/items/ui/ItemName';
import type { Item } from '@/items/types';
import { listedNameOf } from '@/items/pageFolders';
import { useItemsStore } from '@/stores/itemsStore';
import { useOfflineStore } from '@/stores/offlineStore';
import { isRenamingOn, useRenameStore } from '@/stores/renameStore';
import { isAvailableOffline } from '@/stores/selectors/offline';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';

/**
 * The round checkbox: visible on hover or while selected, always reachable by keyboard.
 * `touchBox` (the phone row) makes the button a 44 px box with the 20 px circle drawn inside it: the circle looked
 * right, but the button itself was a 20 px target.
 */
export function SelectCheck({ name, selected, onToggle, className = '', touchBox = false }: { name: string; selected: boolean; onToggle: () => void; className?: string; touchBox?: boolean }) {
  const circle = `flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border ${selected ? 'border-[var(--coral)] bg-[var(--coral)] text-white' : 'border-[var(--line-2)] bg-[var(--paper)]'}`;
  const shown = selected ? 'opacity-100' : 'opacity-0 group-hover/item:opacity-100';
  const mark = selected ? <Check className="h-3 w-3" strokeWidth={2.6} aria-hidden="true" /> : null;
  return (
    <button
      type="button"
      aria-label={`Select ${name}`}
      aria-pressed={selected}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={
        touchBox
          ? `flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${shown} ${className}`
          : `${circle} outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${shown} ${className}`
      }
    >
      {touchBox ? (
        <span data-testid="select-circle" className={circle}>
          {mark}
        </span>
      ) : (
        mark
      )}
    </button>
  );
}

/** The text field a name turns into while it is renamed: Enter saves, Escape cancels, leaving the field saves. */
export function RenameField({ item, className = '', context = 'drive' }: { item: Item; className?: string; context?: NameContext }) {
  const stop = useRenameStore((s) => s.stop);
  const [value, setValue] = useState(baseName(item));
  const done = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  // Focused and selected as it appears, so typing replaces the old name.
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    stop();
    // Only the base name is edited; the extension stays fixed (native ones are re-added by renameItem).
    if (save && value.trim() !== '' && value !== baseName(item)) void renameItem(item, isNativeType(item.type) ? value : keepExtension(value.trim(), splitExtension(item.name, item.type).ext));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter') finish(true);
    else if (event.key === 'Escape') finish(false);
  };

  return (
    <input
      ref={input}
      value={value}
      aria-label={`Rename ${shownName(item.name, item.type, context)}`}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(true)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className={`h-7 min-w-0 flex-1 rounded-md border border-[var(--coral-line)] bg-[var(--paper)] px-2 text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${className}`}
    />
  );
}

/** The name of an item, or a text field when it is being renamed. */
export function EditableName({ item, className = '', context = 'app' }: { item: Item; className?: string; context?: NameContext }) {
  const renaming = useRenameStore(isRenamingOn(item.id, 'stage'));
  const name = useItemsStore((s) => listedNameOf(item, s.byId));
  return renaming ? <RenameField item={item} context={context} /> : <ItemName name={name} type={item.type} className={className} context={context} />;
}

export function StarMark({ starred }: { starred: boolean }) {
  return starred ? <Star className="h-3.5 w-3.5 flex-shrink-0 fill-[var(--coral)] text-[var(--coral)]" strokeWidth={1.6} role="img" aria-label="Starred" /> : null;
}

/** A small badge on items that are available offline (marked, or inside a marked folder). */
export function OfflineMark({ item }: { item: Pick<Item, 'id' | 'path'> }) {
  const offline = useOfflineStore((s) => isAvailableOffline(s.marks, item));
  return offline ? <CircleArrowDown className="h-3.5 w-3.5 flex-shrink-0 text-[var(--ink-2)]" strokeWidth={1.6} role="img" aria-label="Available offline" /> : null;
}

/** The `…` button of a row or tile; opens the same menu as a right click. */
export function RowMenuButton({ item, onOpen, className = '', context = 'drive' }: { item: Item; onOpen: (anchor: PanelAnchor) => void; className?: string; context?: NameContext }) {
  const click = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onOpen(anchorOf(event.currentTarget));
  };
  return (
    <button
      type="button"
      aria-label={`Actions for ${shownName(item.name, item.type, context)}`}
      aria-haspopup="menu"
      onClick={click}
      onDoubleClick={(event) => event.stopPropagation()}
      className={`flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--active)] focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${className}`}
    >
      <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}
