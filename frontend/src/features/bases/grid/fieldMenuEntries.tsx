/**
 * @file fieldMenuEntries.tsx
 * @description The small menu of a column header, in the shared grammar: a quick row (Sort A→Z, Sort Z→A, Filter, Hide), then "Edit field…" (opens the field in the side panel), Rename, freezing and wrapping the column, Insert left and right, Duplicate field, and Delete field last. It always fits: everything with settings lives in the side panel. Pure: it takes what the view knows and returns entries, so it is tested without the grid.
 * Used by: the field menu (FieldMenu.tsx).
 */
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CopyPlus, EyeOff, Filter, PanelLeft, Pencil, Trash2 } from '@/items/icons/lucide';
import type { FieldDef } from '@/items/bases/types';
import type { MenuEntry } from '@/items/ui/MenuList';
import { FieldTypeIcon } from '../fieldIcons';

export interface FieldMenuContext {
  field: FieldDef;
  /** The primary field names each record: it cannot be hidden, unfrozen or deleted. */
  primary: boolean;
  /** The view and the base cannot be changed: only sorting and filtering are offered. */
  readOnly: boolean;
  pinned: boolean;
  wrap: boolean;
  onEdit: () => void;
  onRename: () => void;
  onSort: (dir: 'asc' | 'desc') => void;
  onFilter: () => void;
  onHide: () => void;
  onPin: (pinned: boolean) => void;
  onWrap: (wrap: boolean) => void;
  onInsert: (side: 'left' | 'right') => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const icon = (Icon: typeof Pencil) => <Icon className="h-4 w-4" strokeWidth={1.7} />;

export function fieldMenuEntries(ctx: FieldMenuContext): MenuEntry[] {
  const entries: MenuEntry[] = [
    { id: 'sort-asc', label: 'Sort A→Z', icon: icon(ArrowUp), quick: true, onSelect: () => ctx.onSort('asc') },
    { id: 'sort-desc', label: 'Sort Z→A', icon: icon(ArrowDown), quick: true, onSelect: () => ctx.onSort('desc') },
    { id: 'filter', label: 'Filter', icon: icon(Filter), quick: true, onSelect: ctx.onFilter },
  ];
  if (ctx.readOnly) return entries;
  entries.push(
    { id: 'hide', label: 'Hide', icon: icon(EyeOff), quick: true, disabled: ctx.primary, onSelect: ctx.onHide },
    { id: 'edit', label: 'Edit field…', icon: <FieldTypeIcon type={ctx.field.type} className="h-4 w-4" />, onSelect: ctx.onEdit },
    // Rename swaps the menu for a name field, so the menu stays open.
    { id: 'rename', label: 'Rename', icon: icon(Pencil), keepOpen: true, onSelect: ctx.onRename },
    { id: 'pin', label: ctx.pinned ? 'Unfreeze column' : 'Freeze column', icon: icon(PanelLeft), divider: true, disabled: ctx.primary, onSelect: () => ctx.onPin(!ctx.pinned) },
    { id: 'wrap', label: 'Wrap text', toggle: { on: ctx.wrap }, onSelect: () => ctx.onWrap(!ctx.wrap) },
    { id: 'insert-left', label: 'Insert left', icon: icon(ArrowLeft), divider: true, onSelect: () => ctx.onInsert('left') },
    { id: 'insert-right', label: 'Insert right', icon: icon(ArrowRight), onSelect: () => ctx.onInsert('right') },
    { id: 'duplicate', label: 'Duplicate field', icon: icon(CopyPlus), onSelect: ctx.onDuplicate },
    { id: 'delete', label: 'Delete field', icon: icon(Trash2), danger: true, divider: true, disabled: ctx.primary, onSelect: ctx.onDelete },
  );
  return entries;
}
