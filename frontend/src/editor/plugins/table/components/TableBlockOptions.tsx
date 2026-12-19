/**
 * @file TableBlockOptions.tsx
 * @description Block-level options of a table: first row as a header row, header column, alternating colors, freezing the first column, copying as CSV, and turning the table into a database.
 *
 * Renders as a small "..." trigger button (visible on table-block hover) that opens a portal-based Popover below it. Editor-neutral:
 * the editor gives the table's props and what each switch and action does.
 * Used by: page-editor's table block.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/components/AdvancedTableBlockOptions.tsx
 */
/* eslint-disable react-hooks/refs -- floating-ui's setFloating and setReference are callback refs; the rule reads the hook's refs object as a ref */
import { useState, type ReactNode } from 'react';
import { FloatingPortal, useFloating, offset, flip, shift, autoUpdate } from '@floating-ui/react';
import { Check, Columns2, Database, DatabaseZap, ClipboardCopy, MoreHorizontal, PanelLeftClose, Rows, Rows2 } from '@/items/icons/lucide';
import { Popover } from '@frameer/components/ui';

import type { TableSwitch } from '../commandSets/tableOps';
import type { TableElementProps } from '../types';
import { PluginMenuItem, PluginMenuSeparator } from '@/editor/plugins/shared/PluginMenuItems';
import type { ConvertMode } from './ConvertSheet';
import { TableMenuItem } from './TableMenu';


type Props = {
  /** The block's id, for the menu's portal. */
  blockId: string;
  props: TableElementProps | undefined;
  onToggle: (key: TableSwitch) => void;
  onCopyCsv: () => void;
  onConvert: (mode: ConvertMode) => void;
};

const Toggle = ({ on, onClick, icon, children }: { on: boolean | undefined; onClick: () => void; icon: ReactNode; children: ReactNode }) => (
  <PluginMenuItem onClick={onClick} active={on}>
    {icon}
    <span className="flex-1">{children}</span>
    {on && <Check className="w-4 h-4 shrink-0 text-[var(--color-accent-primary)]" />}
  </PluginMenuItem>
);

const TOGGLES = [
  ['headerRow', <Rows2 key="r" className="w-4 h-4 shrink-0" />, 'First row is a header row'],
  ['headerColumn', <Columns2 key="c" className="w-4 h-4 shrink-0" />, 'Header column'],
  ['alternatingRows', <Rows key="a" className="w-4 h-4 shrink-0" />, 'Alternating colors'],
  ['freezeFirstColumn', <PanelLeftClose key="f" className="w-4 h-4 shrink-0" />, 'Freeze first column'],
] as const;

const TableBlockOptions = ({ blockId, props, onToggle, onCopyCsv, onConvert }: Props) => {
  const [open, setOpen] = useState(false);

  const { refs, floatingStyles } = useFloating({
    placement: 'bottom-end',
    open,
    middleware: [offset(4), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
    strategy: 'fixed',
  });

  const then = (action: () => void) => () => {
    action();
    setOpen(false);
  };

  return (
    <>
      <button
        ref={refs.setReference}
        type="button"
        aria-label="Table options"
        contentEditable={false}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="flex items-center justify-center w-7 h-7 rounded text-[var(--color-text-tertiary)] hover:bg-[var(--color-surface-secondary)] hover:text-[var(--color-text-primary)] transition-colors"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>

      {open && (
        <FloatingPortal id={`table-block-options-${blockId}`}>
          {/* Backdrop to close on outside click */}
          <div className="fixed inset-0 z-[9998]" onClick={() => setOpen(false)} />

          <Popover ref={refs.setFloating} style={{ ...floatingStyles, zIndex: 9999 }} width="auto" padding="sm" className="min-w-[220px]">
            {/* The switches stay open so several can be set in one go */}
            {TOGGLES.map(([key, icon, label]) => (
              <Toggle key={key} on={props?.[key]} onClick={() => onToggle(key)} icon={icon}>{label}</Toggle>
            ))}

            <PluginMenuSeparator />

            <TableMenuItem icon={ClipboardCopy} onClick={then(onCopyCsv)}>Copy as CSV</TableMenuItem>
            <TableMenuItem icon={DatabaseZap} onClick={then(() => onConvert('replace'))}>Convert to database</TableMenuItem>
            <TableMenuItem icon={Database} onClick={then(() => onConvert('copy'))}>Open as database</TableMenuItem>
          </Popover>
        </FloatingPortal>
      )}
    </>
  );
};

export { TableBlockOptions };
