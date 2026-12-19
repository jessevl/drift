/**
 * @file MobileDock.tsx
 * @description The whiteboard toolbar on a phone: a dock at the bottom of the board with Select, Hand, Shapes, Draw, Text and More; More opens a sheet with every other tool, history and zoom as a grid. Selecting something opens the style sheet (colors, then the same drawn tiles as the desktop panel, with Link and Delete); the Style button opens it again. All targets are 44 px. Pinch zoom and two-finger pan come from Excalidraw.
 *
 * Used by: WhiteboardToolbar (below the `md` breakpoint).
 */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Maximize, MoreHorizontal, Redo2, SlidersHorizontal, Undo2, ZoomIn, ZoomOut, type LucideIcon } from '@/items/icons/lucide';
import { MobileSheet } from '@frameer/components';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { stepHistory } from './editElements';
import { IconButton } from './parts';
import { RightGroup } from './RightGroup';
import { ColorBody } from './StyleGroup';
import { StylePanel } from './StylePanel';
import { styleControls } from './styleControls';
import { DropdownTool, ToolButton, type GroupProps } from './ToolGroups';
import { focusCanvas as focusCanvasOf, stepZoom, selectTool, zoomToFit } from './toolActions';
import { ARROWS, DRAW, ERASER, FRAME, HAND, IMAGE, LASER, SELECT, SHAPES, TEXT, type ToolDef } from './toolModel';
import type { ToolbarState } from './toolbarState';

interface MobileDockProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  dark: boolean;
  boardName: string;
  compact?: boolean;
}

/** A tile of the More sheet: a 44 px target with its label under it. */
function Tile({ icon: Icon, label, pressed, onClick }: { icon: LucideIcon; label: string; pressed?: boolean; onClick: (button: HTMLButtonElement) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onClick={(event) => onClick(event.currentTarget)}
      className={`flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-[var(--radius-thumb)] border border-[var(--line)] px-1 text-[12px] ${pressed ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink)]'}`}
    >
      <Icon className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
      <span className="text-center leading-tight">{label}</span>
    </button>
  );
}

export function MobileDock({ api, state, dark, boardName }: MobileDockProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const focusCanvas = useCallback(() => focusCanvasOf(rootRef.current), []);
  const [sheet, setSheet] = useState(false);
  const [styleSheet, setStyleSheet] = useState(false);
  const root = useCallback(() => rootRef.current, []);
  const props: GroupProps = { api, state, dark, focusCanvas, root, boardName, size: 'lg' };
  const controls = styleControls(state);
  const hasStyle = controls.length > 0;
  const colors = controls.flatMap((control) => (control.kind === 'color' ? [control] : []));

  // The sheet opens when a selection begins (nothing selected, then something), so closing it keeps it closed while the same selection is worked on.
  const hasSelection = state.selected.length > 0;
  const [wasSelected, setWasSelected] = useState(false);
  if (hasSelection !== wasSelected) {
    setWasSelected(hasSelection);
    setStyleSheet(hasSelection && hasStyle);
  }

  const restTools: readonly ToolDef[] = [...ARROWS, IMAGE, FRAME, ERASER, LASER];
  const tiles: ReactNode[] = restTools.map((def) => (
    <Tile
      key={def.id}
      icon={def.icon}
      label={def.label}
      pressed={state.tool === def.tool && (def.arrowType === undefined || (def.arrowType === 'elbow') === (state.style.arrowType === 'elbow'))}
      onClick={() => {
        selectTool(api, def);
        setSheet(false);
      }}
    />
  ));

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col items-center gap-2">
      <div role="toolbar" aria-label="Whiteboard tools" className="pointer-events-auto flex max-w-full items-center rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] px-1 py-1 shadow-[var(--shadow-pill)]">
        <ToolButton {...props} def={SELECT} />
        <ToolButton {...props} def={HAND} />
        <DropdownTool {...props} name="Shapes" entries={SHAPES} />
        <ToolButton {...props} def={DRAW} />
        <ToolButton {...props} def={TEXT} />
        {hasStyle ? <IconButton icon={SlidersHorizontal} label="Style" size="lg" pressed={styleSheet} onClick={() => setStyleSheet(true)} /> : null}
        <IconButton icon={MoreHorizontal} label="More tools" size="lg" onClick={() => setSheet(true)} />
      </div>
      <MobileSheet isOpen={styleSheet} onClose={() => setStyleSheet(false)} title="Style">
        <div className="flex flex-col gap-3 p-2">
          {colors.map((control) => (
            <section key={control.id} className="flex flex-col gap-1">
              <h3 className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{control.label}</h3>
              <ColorBody control={control} dark={dark} api={api} />
            </section>
          ))}
          <StylePanel
            api={api}
            state={state}
            root={root}
            edit
            done={() => {
              setStyleSheet(false);
              focusCanvas();
            }}
          />
        </div>
      </MobileSheet>
      <MobileSheet isOpen={sheet} onClose={() => setSheet(false)} title="More tools">
        <div className="grid grid-cols-4 gap-2 p-3">
          {tiles}
          <Tile icon={Undo2} label="Undo" onClick={(button) => stepHistory(button, 'undo')} />
          <Tile icon={Redo2} label="Redo" onClick={(button) => stepHistory(button, 'redo')} />
          <Tile icon={ZoomOut} label="Zoom out" onClick={() => stepZoom(api, 'out')} />
          <Tile icon={ZoomIn} label="Zoom in" onClick={() => stepZoom(api, 'in')} />
          <Tile icon={Maximize} label="Fit to content" onClick={() => zoomToFit(api)} />
        </div>
        <div role="group" aria-label="Board" className="flex items-center justify-center gap-1 px-3 pb-3">
          <RightGroup api={api} state={state} boardName={boardName} focusCanvas={focusCanvas} size="lg" />
        </div>
      </MobileSheet>
    </div>
  );
}
