/**
 * @file WhiteboardToolbar.tsx
 * @description The interface around a board's canvas, replacing Excalidraw's own (which is hidden): the tool dock on the left, the style bar that floats above the selection, Undo and Redo at the bottom left, the minimap and zoom pill at the bottom right, and the "Export and more" button at the top right. Below `md` it becomes a bottom dock (see MobileDock); an embed (`compact`) keeps only the dock and the style bar.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx
 *
 * The layer sits over the canvas inside the board container, so the same interface serves the full-page board and the embed in a page. It lets pointer events through except on its own controls.
 * Used by: WhiteboardCanvas.
 */
import { useMediaQuery } from '@frameer/hooks/useMobileDetection';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { BoardMenu } from './BoardMenu';
import { CanvasPills } from './CanvasPills';
import { MobileDock } from './MobileDock';
import { StyleBar } from './StyleBar';
import { ToolDock } from './ToolDock';
import type { ToolbarState } from './toolbarState';

export interface WhiteboardToolbarProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  dark: boolean;
  /** The board's name without its extension, for exported files. */
  boardName: string;
  /** An embed has less room: only the dock and the style bar show. */
  compact?: boolean;
}

function DesktopLayer({ api, state, dark, boardName, compact }: WhiteboardToolbarProps) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      <ToolDock api={api} state={state} compact={compact} />
      <StyleBar api={api} state={state} dark={dark} />
      {compact ? null : (
        <>
          <BoardMenu api={api} state={state} boardName={boardName} />
          <CanvasPills api={api} state={state} dark={dark} />
        </>
      )}
    </div>
  );
}

export function WhiteboardToolbar(props: WhiteboardToolbarProps) {
  const phone = useMediaQuery('(max-width: 767px)');
  return phone ? <MobileDock {...props} /> : <DesktopLayer {...props} />;
}
