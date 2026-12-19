/**
 * @file ColumnMenu.tsx
 * @description The menu of a column: insert left or right, duplicate, move, align, color, fit the width to the text, delete.
 * Editor-neutral: the editor gives the column's alignment and colour and the actions.
 * Used by: page-editor's table block.
 */
import { useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, ArrowLeftIcon, ArrowRightIcon, Copy, MoveHorizontal, MoveLeftIcon, MoveRightIcon, Paintbrush, TrashIcon } from '@/items/icons/lucide';

import { PluginMenuSeparator } from '@/editor/plugins/shared/PluginMenuItems';
import { PalettePicker } from '@/items/ui/PalettePicker';
import type { BackgroundColor, ColumnAlignment } from '../types';
import { TableMenu, TableMenuItem, type MenuAnchor } from './TableMenu';

/** What the column menu does to its column. */
export interface ColumnActions {
  insert: (mode: 'before' | 'after') => void;
  duplicate: () => void;
  move: (direction: -1 | 1) => void;
  /** Left is no entry (null). */
  align: (alignment: ColumnAlignment | null) => void;
  setColor: (color: BackgroundColor) => void;
  fitToText: () => void;
  /** Removes the column (the table keeps its last one). */
  remove: () => void;
}

type Props = MenuAnchor & {
  /** Portal id of the menu. */
  id: string;
  alignment: ColumnAlignment;
  color: BackgroundColor;
  actions: ColumnActions;
  onClose: () => void;
};

export function ColumnMenu({ id, alignment, color, actions, onClose, refs, style }: Props) {
  const [showColors, setShowColors] = useState(false);
  const run = (action: () => void) => () => {
    action();
    onClose();
  };

  return (
    <TableMenu id={id} title="Column options" onClose={onClose} refs={refs} style={style}>
      <TableMenuItem icon={ArrowLeftIcon} onClick={run(() => actions.insert('before'))}>Insert left</TableMenuItem>
      <TableMenuItem icon={ArrowRightIcon} onClick={run(() => actions.insert('after'))}>Insert right</TableMenuItem>
      <TableMenuItem icon={Copy} onClick={run(actions.duplicate)}>Duplicate</TableMenuItem>
      <PluginMenuSeparator />
      {/* Moving keeps the menu open, so a column can be walked several places. */}
      <TableMenuItem icon={MoveRightIcon} onClick={() => actions.move(1)}>Move right</TableMenuItem>
      <TableMenuItem icon={MoveLeftIcon} onClick={() => actions.move(-1)}>Move left</TableMenuItem>
      <PluginMenuSeparator />
      {([['left', AlignLeft, 'Align left'], ['center', AlignCenter, 'Align center'], ['right', AlignRight, 'Align right']] as const).map(([value, icon, label]) => (
        <TableMenuItem key={value} icon={icon} onClick={run(() => actions.align(value === 'left' ? null : value))} active={alignment === value}>{label}</TableMenuItem>
      ))}
      <PluginMenuSeparator />
      <TableMenuItem icon={Paintbrush} onClick={() => setShowColors((v) => !v)}>Column color</TableMenuItem>
      {showColors && (
        <PalettePicker
          selected={color}
          onSelect={(value) => {
            actions.setColor(value);
            onClose();
          }}
        />
      )}
      <TableMenuItem icon={MoveHorizontal} onClick={run(actions.fitToText)}>Fit to text</TableMenuItem>
      <PluginMenuSeparator />
      <TableMenuItem icon={TrashIcon} onClick={run(actions.remove)} destructive>Delete column</TableMenuItem>
    </TableMenu>
  );
}
