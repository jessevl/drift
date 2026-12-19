/**
 * @file FieldMenu.tsx
 * @description The small menu of a column header (fieldMenuEntries.tsx) in a floating panel at the header, its chevron or the pointer; "Rename" swaps the list for a name field in the same panel (Enter or Save renames, Escape leaves the name as it was).
 * Used by: the base view, for the grid's column headers.
 */
import { useState } from 'react';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import type { PanelAnchor } from '@/items/ui/anchor';
import { fieldMenuEntries, type FieldMenuContext } from './fieldMenuEntries';

const INPUT = 'h-8 min-w-0 flex-1 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] focus:border-[var(--focus-ring)] focus:outline-none';
const SAVE = 'h-8 flex-shrink-0 rounded-md bg-[var(--coral-strong)] px-3 text-[13px] font-medium text-[var(--color-button-primary-text)] hover:brightness-105 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

interface Props {
  anchor: PanelAnchor;
  context: Omit<FieldMenuContext, 'onRename'>;
  onRename: (name: string) => void;
  onClose: () => void;
}

export function FieldMenu({ anchor, context, onRename, onClose }: Props) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(context.field.name);
  if (renaming) {
    const save = () => {
      if (name.trim() && name.trim() !== context.field.name) onRename(name);
      onClose();
    };
    return (
      <FloatingPanel anchor={anchor} onClose={onClose} label={`Rename ${context.field.name}`} className="w-[260px]">
        <form
          className="flex items-center gap-2 p-2"
          data-testid="field-rename"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input autoFocus aria-label="Field name" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} className={INPUT} />
          <button type="submit" className={SAVE}>
            Save
          </button>
        </form>
      </FloatingPanel>
    );
  }
  return (
    <FloatingPanel anchor={anchor} onClose={onClose} label={`${context.field.name} field`} role="menu" className="w-[256px]">
      <div data-testid="field-menu">
        <MenuList entries={fieldMenuEntries({ ...context, onRename: () => setRenaming(true) })} onDone={onClose} />
      </div>
    </FloatingPanel>
  );
}
