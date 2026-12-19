/**
 * @file ToolDock.tsx
 * @description The left tool dock of a board: a vertical card with Select and Hand, then the Shapes, Arrows and lines and Draw flyouts, Text, Sticky note and Image, then Eraser. Nine buttons, so the dock fits a short window (below 700 px of window height the buttons shrink to 32 px rather than scroll); the tools inside a flyout keep their own keys (the Frame tool, which has no button, keeps F). The current tool is coral-soft with a coral icon. The dock is one tab stop, moved with Up and Down.
 *
 * Sticky note has its own key (S), handled here because Excalidraw has no such tool. Choosing a tool with Enter hands the keyboard back to the canvas, so the next key press draws.
 * Used by: WhiteboardToolbar.
 */
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { StickyNote } from '@/items/icons/lucide';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { DockButton, ToolFace } from './DockButton';
import { addStickyNote } from './sticky';
import { ToolFlyout } from './ToolFlyout';
import { selectTool, focusCanvas as focusCanvasOf } from './toolActions';
import { ERASER, HAND, IMAGE, SELECT, TEXT, TOOL_GROUPS, currentEntry, type ToolDef } from './toolModel';
import type { ToolbarState } from './toolbarState';
import { useRovingFocus } from './useRovingFocus';

interface ToolDockProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  /** An embed has no pills below the dock, so the dock may be taller. */
  compact?: boolean;
}

/** In a window under 700 px tall the nine buttons shrink from 40 to 32 px, so the dock still fits with no scrolling (it was 404 px tall; it is now about 330). */
const SHORT_WINDOW = '[@media(max-height:700px)]:[&_[data-toolbar-item]]:h-8 [@media(max-height:700px)]:[&_[data-toolbar-item]]:w-8';

function Rule() {
  return <span aria-hidden="true" className="mx-1 my-1 h-px flex-shrink-0 bg-[var(--line)]" />;
}

/** Whether a key press belongs to a field being typed in, not to the canvas. */
function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));
}

export function ToolDock({ api, state, compact = false }: ToolDockProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const focusCanvas = useCallback(() => focusCanvasOf(rootRef.current), []);
  const roving = useRovingFocus(rootRef, focusCanvas, 'vertical');

  // S drops a sticky note, while the board has the keyboard and never while text is being typed.
  useEffect(() => {
    const board = rootRef.current?.closest('[data-whiteboard-root]');
    if (!board) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 's' || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (!(event.target instanceof Element) || !board.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      addStickyNote(api);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [api]);

  const tool = (def: ToolDef): ReactNode => (
    <DockButton
      key={def.id}
      face={<ToolFace def={def} />}
      label={def.label}
      shortcut={def.key}
      pressed={currentEntry([def], state.tool, state.style.arrowType) !== undefined}
      onClick={(event) => {
        selectTool(api, def);
        // detail is 0 for a key press: hand the keyboard back to the canvas.
        if (event.detail === 0) focusCanvas();
      }}
    />
  );
  const group = (key: keyof typeof TOOL_GROUPS): ReactNode => <ToolFlyout group={TOOL_GROUPS[key]} api={api} state={state} focusCanvas={focusCanvas} />;

  return (
    <div
      ref={rootRef}
      role="toolbar"
      aria-label="Tools"
      aria-orientation="vertical"
      onFocus={roving.onFocus}
      onKeyDown={roving.onKeyDown}
      data-testid="whiteboard-tool-dock"
      className={`pointer-events-auto absolute top-1/2 left-4 z-10 flex ${compact ? 'max-h-[calc(100%-24px)]' : 'max-h-[calc(100%-144px)]'} w-[52px] -translate-y-1/2 flex-col gap-0.5 overflow-y-auto ${SHORT_WINDOW} rounded-[var(--radius-list)] border border-[var(--line-2)] bg-[var(--paper)] p-1.5 shadow-[var(--shadow-float)]`}
    >
      {tool(SELECT)}
      {tool(HAND)}
      <Rule />
      {group('shapes')}
      {group('arrows')}
      {group('draw')}
      {tool(TEXT)}
      <DockButton face={<StickyNote className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />} label="Sticky note" shortcut="S" pressed={false} onClick={() => addStickyNote(api)} />
      {tool(IMAGE)}
      <Rule />
      {tool(ERASER)}
    </div>
  );
}
