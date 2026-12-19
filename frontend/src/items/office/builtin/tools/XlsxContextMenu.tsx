/**
 * @file XlsxContextMenu.tsx
 * @description The right-click menu of the spreadsheet's cells, as designed, on Drift's menu: Cut, Copy, Paste and Paste as plain text; insert rows above or below and columns left or right; delete rows or columns and clear contents; then Drift's Sort A to Z, Sort Z to A, Fill down and Fill right. A right click in the grid (or the Menu key, or Shift+F10) opens it at the pointer instead of the editor's menu; the row and column headers keep the editor's own menus (they hold Freeze). The entries run the editor's commands and Drift's data plugin.
 * Used by: XlsxPane.
 */
import { useEffect, useRef } from 'react';
import type { XlsxPluginCommandId } from '@betteroffice/xlsx-react';
import { useContextMenu } from '@frameer/components/ui/useContextMenu';
import type { ContextMenuItem } from '@frameer/components/ui/ContextMenuContent';
import { MOD } from './menuKit';
import { XLSX_DOM, type XlsxStore } from '../boContract';

const DATA = (local: string) => `plugin:drift-data/${local}` as XlsxPluginCommandId;

type Plain = 'cut' | 'copy' | 'paste' | 'pastePlainText' | 'clearContents' | 'deleteRows' | 'deleteColumns';

export function XlsxContextMenu({ store }: { store: XlsxStore | null }) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const menu = useContextMenu(() => {
    if (!store) return [];
    const plain = (id: Plain, label: string, line: ContextMenuItem['line'], extra: Partial<ContextMenuItem> = {}): ContextMenuItem => ({ id, label, line, disabled: !store.getState(id, null).enabled, onClick: () => void store.execute(id, null), ...extra });
    const data = (local: string, label: string, line: ContextMenuItem['line'], extra: Partial<ContextMenuItem> = {}): ContextMenuItem => ({ id: local, label, line, disabled: !store.getState(DATA(local), null).enabled, onClick: () => void store.execute(DATA(local), null), ...extra });
    const rows = (position: 'above' | 'below'): ContextMenuItem => ({ id: `rows-${position}`, label: `Insert rows ${position}`, line: position === 'above' ? 'insertabove' : 'subitem', disabled: !store.getState('insertRows', { position }).enabled, onClick: () => void store.execute('insertRows', { position }) });
    const cols = (position: 'left' | 'right'): ContextMenuItem => ({ id: `cols-${position}`, label: `Insert columns ${position}`, line: position === 'left' ? 'colleft' : 'colright', disabled: !store.getState('insertColumns', { position }).enabled, onClick: () => void store.execute('insertColumns', { position }) });
    return [
      plain('cut', 'Cut', 'cut', { hint: `${MOD} X` }),
      plain('copy', 'Copy', 'clipboard', { hint: `${MOD} C` }),
      plain('paste', 'Paste', 'paste', { hint: `${MOD} V` }),
      plain('pastePlainText', 'Paste as plain text', 'pasteplain', { hint: `${MOD} ⇧ V` }),
      { ...rows('above'), divider: true },
      rows('below'),
      cols('left'),
      cols('right'),
      plain('deleteRows', 'Delete rows', 'rowdelete', { divider: true }),
      plain('deleteColumns', 'Delete columns', 'coldelete'),
      plain('clearContents', 'Clear contents', 'eraser', { hint: 'Del' }),
      data('sortAscending', 'Sort A to Z', 'sort', { divider: true }),
      data('sortDescending', 'Sort Z to A', 'sort'),
      data('fillDown', 'Fill down', 'todown', { hint: `${MOD} D` }),
      data('fillRight', 'Fill right', 'arrowright', { hint: `${MOD} R` }),
    ];
  }, { label: 'Cell actions' });

  const open = menu.open;
  useEffect(() => {
    const root = hostRef.current?.closest<HTMLElement>('.drift-xlsx');
    if (!root || !store) return undefined;
    const onContext = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(XLSX_DOM.grid) || event.target.closest(XLSX_DOM.headers)) return;
      event.preventDefault();
      event.stopPropagation();
      open({ x: event.clientX, y: event.clientY }, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
      const grid = root.querySelector(XLSX_DOM.grid);
      if (!grid?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      open(grid, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    root.addEventListener('contextmenu', onContext, true);
    root.addEventListener('keydown', onKey, true);
    return () => {
      root.removeEventListener('contextmenu', onContext, true);
      root.removeEventListener('keydown', onKey, true);
    };
  }, [store, open]);

  return (
    <span ref={hostRef} hidden>
      {menu.menu}
    </span>
  );
}
