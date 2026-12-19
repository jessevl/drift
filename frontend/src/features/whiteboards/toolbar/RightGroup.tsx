/**
 * @file RightGroup.tsx
 * @description The board-wide buttons of the phone sheet (the desktop has them in BoardMenu): the grid toggle, the Export menu (PNG, SVG, copy as PNG, with background and scale), Find in board, and More (clear canvas with a confirmation, unlock all, keyboard shortcuts). Also exports the find form and the shortcuts list, which BoardMenu shows in panels.
 *
 * Used by: MobileDock, BoardMenu.
 */
import { useState, type FormEvent } from 'react';
import { Download, Grid3x3, MoreHorizontal, Search } from '@/items/icons/lucide';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import type { MenuEntry } from '@/items/ui/MenuList';
import { unlockAll } from './arrangeActions';
import { SHORTCUTS, confirmClear } from './boardActions';
import { copyPng, exportPng, exportSvg, hasDrawing, type ExportOptions } from './exportBoard';
import { findText } from './findText';
import { IconButton, MenuTrigger } from './parts';
import { focusRing } from './styles';
import type { ToolbarState } from './toolbarState';

interface RightProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  /** The board's name without its extension, for exported files. */
  boardName: string;
  focusCanvas: () => void;
  size?: 'md' | 'lg';
}

export function Panel({ anchor, onClose, label, children }: { anchor: PanelAnchor; onClose: () => void; label: string; children: React.ReactNode }) {
  return (
    <FloatingPanel anchor={anchor} onClose={onClose} label={label} className="!min-w-[260px] p-3">
      {children}
    </FloatingPanel>
  );
}

/** The find field with its match counter and Prev and Next. */
export function FindForm({ api }: { api: ExcalidrawImperativeAPI }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const matches = findText(api.getSceneElements(), query);
  const show = (id: string | undefined) => {
    const element = api.getSceneElements().find((candidate) => candidate.id === id);
    if (!element) return;
    api.updateScene({ appState: { selectedElementIds: { [element.id]: true } } as unknown as AppState });
    api.scrollToContent(element, { animate: true });
  };
  const step = (delta: number) => {
    if (matches.length === 0) return;
    const next = (index + delta + matches.length) % matches.length;
    setIndex(next);
    show(matches[next]);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    step(1);
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2">
      <input
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setIndex(0);
        }}
        aria-label="Find text in board"
        placeholder="Find text"
        className="h-8 min-w-0 flex-1 rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      />
      <span aria-live="polite" className="w-12 text-right text-[12px] tabular-nums text-[var(--ink-2)]">
        {query.trim() === '' ? '' : matches.length === 0 ? 'None' : `${Math.min(index, matches.length - 1) + 1} of ${matches.length}`}
      </span>
      <button type="button" onClick={() => step(-1)} aria-label="Previous match" className={`h-8 rounded-[var(--radius-tree)] px-2 text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)] ${focusRing}`}>
        Prev
      </button>
      <button type="submit" aria-label="Next match" className={`h-8 rounded-[var(--radius-tree)] px-2 text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)] ${focusRing}`}>
        Next
      </button>
    </form>
  );
}

function FindButton({ api, size }: Pick<RightProps, 'api' | 'size'>) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  return (
    <>
      <IconButton icon={Search} label="Find in board" size={size} pressed={anchor !== null} onClick={(button) => setAnchor(anchor ? null : anchorOf(button))} />
      {anchor ? (
        <Panel anchor={anchor} onClose={() => setAnchor(null)} label="Find in board">
          <FindForm api={api} />
        </Panel>
      ) : null}
    </>
  );
}

/** The keyboard shortcuts list, for a panel. */
export function ShortcutsBody() {
  return (
    <>
      <h2 className="mb-2 text-[13px] font-semibold text-[var(--ink)]">Keyboard shortcuts</h2>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[13px]">
        {SHORTCUTS.map(([action, keys]) => (
          <div key={action} className="contents">
            <dt className="text-[var(--ink)]">{action}</dt>
            <dd className="text-right text-[var(--ink-2)]">{keys}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function ExportMenu({ api, boardName, focusCanvas, size }: Pick<RightProps, 'api' | 'boardName' | 'focusCanvas' | 'size'>) {
  const [background, setBackground] = useState(true);
  const [scale, setScale] = useState<ExportOptions['scale']>(1);
  const options: ExportOptions = { background, scale, name: boardName };
  const empty = !hasDrawing(api);
  const entries: MenuEntry[] = [
    { id: 'png', label: 'Export as PNG', disabled: empty, onSelect: () => void exportPng(api, options) },
    { id: 'svg', label: 'Export as SVG', disabled: empty, onSelect: () => void exportSvg(api, options) },
    { id: 'copy', label: 'Copy as PNG', disabled: empty, onSelect: () => void copyPng(api, options).catch(() => undefined) },
    { id: 'background', label: 'With background', divider: true, heading: 'Options', checked: background, keepOpen: true, onSelect: () => setBackground((value) => !value) },
    ...([1, 2, 3] as const).map((value) => ({ id: `scale-${value}`, label: `${value}x scale`, checked: scale === value, keepOpen: true, onSelect: () => setScale(value) })),
  ];
  return <MenuTrigger label="Export" face={<Download className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />} entries={entries} onChosen={focusCanvas} size={size} />;
}

function MoreMenu({ api, focusCanvas, size }: Pick<RightProps, 'api' | 'focusCanvas' | 'size'>) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const clear = () => confirmClear(api);
  const entries: MenuEntry[] = [
    { id: 'unlock', label: 'Unlock all', onSelect: () => unlockAll(api) },
    { id: 'shortcuts', label: 'Keyboard shortcuts', onSelect: () => setAnchor({ x: window.innerWidth / 2 - 160, y: 120 }) },
    { id: 'clear', label: 'Clear canvas…', divider: true, danger: true, onSelect: clear },
  ];
  return (
    <>
      <MenuTrigger label="More options" face={<MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />} entries={entries} onChosen={focusCanvas} size={size} />
      {anchor ? (
        <Panel anchor={anchor} onClose={() => setAnchor(null)} label="Keyboard shortcuts">
          <ShortcutsBody />
        </Panel>
      ) : null}
    </>
  );
}

export function RightGroup({ api, state, boardName, focusCanvas, size }: RightProps) {
  return (
    <>
      <IconButton icon={Grid3x3} label="Grid" size={size} pressed={state.grid} onClick={() => api.updateScene({ appState: { gridModeEnabled: !state.grid } as unknown as AppState })} />
      <ExportMenu api={api} boardName={boardName} focusCanvas={focusCanvas} size={size} />
      <FindButton api={api} size={size} />
      <MoreMenu api={api} focusCanvas={focusCanvas} size={size} />
    </>
  );
}
