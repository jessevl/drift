/**
 * @file ItemTitle.tsx
 * @description The icon and the name of an opened item as two buttons: the glyph opens the one icon-and-color picker, the name turns into an inline field (Enter saves, Escape cancels; the extension stays, greyed). The same pieces sit in every item's header: the docked bar's last crumb, and the title rows of pages and bases. In the docked bar's crumb (`action="move"`) the name opens Move instead, and a small pencil beside it ("Rename (F2)", shown on hover and keyboard focus) turns the name into the field; F2 renames the open item from anywhere on the page, there too.
 * Used by: the breadcrumb (AppCrumbs, the last crumb), the base view's title row.
 */
import { useEffect, type ReactNode } from 'react';
import { RenameField } from '@/items/children/parts';
import type { Item } from '@/items/types';
import { useDraftName } from '@/stores/draftNameStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { movableOf } from '@/stores/selectors/pageFolders';
import { ChevronDown, Pencil } from '@/items/icons/lucide';
import { isRenamingOn, useRenameStore } from '@/stores/renameStore';
import { anchorOf } from './anchor';
import { ItemName } from './ItemName';

/** Whether a key press happened in a place that has its own use for F2 (a field, the grid, a list). */
function ownsKeys(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest('input, textarea, select, [role="grid"], [role="tree"], [role="listbox"]') !== null;
}

/** The glyph as a button that opens the picker (icons and the ten hues) under it. */
export function TitleIconButton({ item, children }: { item: Item; children: ReactNode }) {
  const open = useItemMenuStore((s) => s.overlay?.kind === 'color' && s.overlay.items[0]?.id === item.id);
  return (
    <button
      type="button"
      aria-label={item.icon || item.color ? 'Change icon and color' : 'Add icon and color'}
      aria-haspopup="dialog"
      aria-expanded={open}
      title="Change icon"
      onClick={(event) => useItemMenuStore.getState().open('color', [item], anchorOf(event.currentTarget))}
      className={`flex flex-shrink-0 items-center justify-center rounded-[var(--radius-tree)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] max-sm:-mx-2.5 max-sm:h-11 max-sm:w-11 hover:bg-[var(--hover)] hover:shadow-[inset_0_0_0_1.5px_var(--line-2)] ${
        open ? 'bg-[var(--hover)] shadow-[inset_0_0_0_1.5px_var(--line-2)]' : ''
      }`}
    >
      {children}
    </button>
  );
}

/**
 * The name as a button that opens Move (an index page moves as its page folder, so its subpages come along). The docked bar's
 * crumb draws it for every open item; it has no rename of its own, so it never competes with a title row's field.
 */
export function MoveTitleName({ item, className = '', hint = 'Move' }: { item: Item; className?: string; hint?: string }) {
  const name = useDraftName(item.id, item.name);
  return (
    <button
      type="button"
      title={hint}
      data-testid="crumb-name"
      aria-haspopup="dialog"
      onClick={() => useDestinationPickerStore.getState().request('move', [movableOf(useItemsStore.getState(), item)])}
      className={`group flex min-w-0 items-center gap-1 rounded-[var(--radius-tree)] px-1.5 py-0.5 text-left outline-none max-sm:min-h-11 hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${className}`}
    >
      <span className="min-w-0 truncate">
        <ItemName name={name} type={item.type} />
      </span>
      <ChevronDown className="h-3.5 w-3.5 flex-none text-[var(--ink-3)] group-hover:text-[var(--ink-2)]" strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}

/** The quiet way to rename the open item from its crumb: a pencil after the name, shown while the crumb is hovered or the pencil has keyboard focus. It starts the header's rename (the crumb's own field, or a title row's). */
export function RenameTitleButton({ item }: { item: Item }) {
  return (
    <button
      type="button"
      aria-label="Rename (F2)"
      title="Rename (F2)"
      data-testid="crumb-rename"
      onClick={() => useRenameStore.getState().start(item.id, 'header')}
      className="flex h-7 w-7 flex-none items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink-3)] opacity-0 outline-none transition-opacity hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] group-hover/name:opacity-100 max-sm:hidden"
    >
      <Pencil className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}

/** The name as a button; renaming shows the field with its hint. */
export function TitleName({ item, className = '', action = 'rename' }: { item: Item; className?: string; action?: 'rename' | 'move' }) {
  const renaming = useRenameStore(isRenamingOn(item.id, 'header'));
  // A page's title is typed in place; its draft shows here before it is committed.
  const name = useDraftName(item.id, item.name);

  // F2 renames the open item from anywhere that does not use the key itself.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F2' || event.defaultPrevented || ownsKeys(event.target)) return;
      event.preventDefault();
      useRenameStore.getState().start(item.id, 'header');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item.id]);

  if (renaming) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <RenameField item={item} className="h-[34px] !rounded-[var(--radius-tree)] !border-0 !px-2.5 !text-[15px] font-semibold shadow-[inset_0_0_0_1.5px_var(--coral),0_0_0_4px_var(--coral-soft)]" />
        <span className="hidden flex-shrink-0 text-xs text-[var(--ink-2)] sm:inline">↵ save · Esc cancel</span>
      </span>
    );
  }
  if (action === 'move') {
    return (
      <span className="group/name flex min-w-0 items-center">
        <MoveTitleName item={item} className={className} hint="Move" />
        <RenameTitleButton item={item} />
      </span>
    );
  }
  return (
    <button
      type="button"
      title="Rename · F2"
      onClick={() => useRenameStore.getState().start(item.id, 'header')}
      className={`min-w-0 truncate rounded-[var(--radius-tree)] px-1.5 py-0.5 text-left outline-none max-sm:flex max-sm:min-h-11 max-sm:items-center hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${className}`}
    >
      <ItemName name={name} type={item.type} />
    </button>
  );
}
