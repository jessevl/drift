/**
 * @file BoardMenu.tsx
 * @description The "Export and more" menu of a board (its "..." button is in the docked bar): Find in board, Export as PNG or SVG, Copy as PNG (with background and scale options), Grid, Zoom to selection, Unlock all, Keyboard shortcuts and Clear canvas. Export and search live here so the dock and the pills only hold tools and the view.
 *
 * Used by: WhiteboardToolbar.
 */
import { useEffect, useState } from 'react';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { useBoardMenuStore } from '@/stores/boardMenuStore';
import { unlockAll } from './arrangeActions';
import { copyPng, exportPng, exportSvg, hasDrawing, type ExportOptions } from './exportBoard';
import { confirmClear } from './boardActions';
import { FindForm, Panel, ShortcutsBody } from './RightGroup';
import { focusCanvas as focusCanvasOf, zoomToSelection } from './toolActions';
import type { ToolbarState } from './toolbarState';

interface BoardMenuProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  /** The board's name without its extension, for exported files. */
  boardName: string;
}

type Open = { kind: 'menu' | 'find' | 'shortcuts'; anchor: PanelAnchor };

export function BoardMenu({ api, state, boardName }: BoardMenuProps) {
  const [open, setOpen] = useState<Open | null>(null);
  // The button is in the docked bar; it asks through the store and the menu opens under it.
  useEffect(
    () =>
      useBoardMenuStore.subscribe((state) => {
        if (!state.request) return;
        setOpen({ kind: 'menu', anchor: state.request });
        state.clear();
      }),
    [],
  );
  const [background, setBackground] = useState(true);
  const [scale, setScale] = useState<ExportOptions['scale']>(1);
  const options: ExportOptions = { background, scale, name: boardName };
  const empty = !hasDrawing(api);
  const close = () => setOpen(null);
  // The panels open where the button is, whichever entry asked for them.
  const here = (kind: Open['kind']) => {
    if (open) setOpen({ kind, anchor: open.anchor });
  };

  const entries: MenuEntry[] = [
    { id: 'find', label: 'Find in board', onSelect: () => here('find') },
    { id: 'png', label: 'Export as PNG', divider: true, disabled: empty, onSelect: () => void exportPng(api, options) },
    { id: 'svg', label: 'Export as SVG', disabled: empty, onSelect: () => void exportSvg(api, options) },
    { id: 'copy', label: 'Copy as PNG', disabled: empty, onSelect: () => void copyPng(api, options).catch(() => undefined) },
    { id: 'background', label: 'With background', heading: 'Export options', checked: background, keepOpen: true, onSelect: () => setBackground((value) => !value) },
    ...([1, 2, 3] as const).map((value) => ({ id: `scale-${value}`, label: `${value}x scale`, checked: scale === value, keepOpen: true, onSelect: () => setScale(value) })),
    {
      id: 'grid',
      label: 'Grid',
      divider: true,
      checked: state.grid,
      onSelect: () => api.updateScene({ appState: { gridModeEnabled: !state.grid } as unknown as AppState }),
    },
    { id: 'zoom-selection', label: 'Zoom to selection', disabled: state.selected.length === 0, onSelect: () => zoomToSelection(api) },
    { id: 'unlock', label: 'Unlock all', onSelect: () => unlockAll(api) },
    { id: 'shortcuts', label: 'Keyboard shortcuts', onSelect: () => here('shortcuts') },
    { id: 'clear', label: 'Clear canvas…', divider: true, danger: true, onSelect: () => confirmClear(api) },
  ];

  return (
    <>
      {open?.kind === 'menu' ? (
        <FloatingPanel anchor={open.anchor} onClose={close} label="Export and more" role="menu" className="!min-w-[200px]">
          <MenuList
            entries={entries}
            onDone={() => {
              // An entry that opened a panel has already replaced the menu.
              setOpen((current) => (current?.kind === 'menu' ? null : current));
              focusCanvasOf(document.querySelector('[data-whiteboard-root]'));
            }}
          />
        </FloatingPanel>
      ) : null}
      {open?.kind === 'find' ? (
        <Panel anchor={open.anchor} onClose={close} label="Find in board">
          <FindForm api={api} />
        </Panel>
      ) : null}
      {open?.kind === 'shortcuts' ? (
        <Panel anchor={open.anchor} onClose={close} label="Keyboard shortcuts">
          <ShortcutsBody />
        </Panel>
      ) : null}
    </>
  );
}
