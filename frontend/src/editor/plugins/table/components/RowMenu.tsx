/**
 * @file RowMenu.tsx
 * @description The menu of a row: insert above or below, duplicate, move, color, delete. Editor-neutral: the editor gives the row's
 * colour and the actions.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/components/AdvancedTableRowOptions.tsx
 * Used by: RowHandle's menu in page-editor's table block.
 */
import { useState } from 'react';
import { Copy, CornerDownRight, CornerUpRight, MoveDownIcon, MoveUpIcon, Paintbrush, TrashIcon } from '@/items/icons/lucide';

import { PluginMenuSeparator } from '@/editor/plugins/shared/PluginMenuItems';
import { PalettePicker } from '@/items/ui/PalettePicker';
import type { BackgroundColor } from '../types';
import { TableMenu, TableMenuItem, type MenuAnchor } from './TableMenu';

/** What the row menu does to its row. */
export interface RowActions {
  insert: (mode: 'before' | 'after') => void;
  duplicate: () => void;
  move: (direction: -1 | 1) => void;
  setColor: (color: BackgroundColor) => void;
  /** Removes the row (the table keeps its last one). */
  remove: () => void;
}

type Props = MenuAnchor & {
  /** Portal id of the menu. */
  id: string;
  color: BackgroundColor;
  actions: RowActions;
  onClose: () => void;
};

export function RowMenu({ id, color, actions, onClose, refs, style }: Props) {
  const [showColors, setShowColors] = useState(false);
  const run = (action: () => void) => () => {
    action();
    onClose();
  };

  return (
    <TableMenu id={id} title="Row options" onClose={onClose} refs={refs} style={style}>
      <TableMenuItem icon={CornerUpRight} onClick={run(() => actions.insert('before'))}>Insert above</TableMenuItem>
      <TableMenuItem icon={CornerDownRight} onClick={run(() => actions.insert('after'))}>Insert below</TableMenuItem>
      <TableMenuItem icon={Copy} onClick={run(actions.duplicate)}>Duplicate</TableMenuItem>
      <PluginMenuSeparator />
      <TableMenuItem icon={MoveUpIcon} onClick={run(() => actions.move(-1))}>Move up</TableMenuItem>
      <TableMenuItem icon={MoveDownIcon} onClick={run(() => actions.move(1))}>Move down</TableMenuItem>
      <PluginMenuSeparator />
      <TableMenuItem icon={Paintbrush} onClick={() => setShowColors((v) => !v)}>Row color</TableMenuItem>
      {showColors && (
        <PalettePicker
          selected={color}
          onSelect={(value) => {
            actions.setColor(value);
            onClose();
          }}
        />
      )}
      <PluginMenuSeparator />
      <TableMenuItem icon={TrashIcon} onClick={run(actions.remove)} destructive>Delete row</TableMenuItem>
    </TableMenu>
  );
}
