/**
 * @file useEditorKeys.ts
 * @description The editor's keyboard shortcuts (LightCraft-compatible where it makes sense): hold \ for the original, S split view, Y side by side, J clipping, 1 to 8 pick a tool, C crop, H heal, M masks, O the mask overlay, ? the list of shortcuts, Delete removes the selected heal spot, ⌘Z and ⇧⌘Z undo and redo, ⌘C and ⌘V copy and paste edits, + and − zoom the photo and 0 fits it, Escape to step out (a zoomed photo goes back to fit first). Keys typed into a text field are left alone.
 * Used by: the photo editor.
 */
import { useCallback } from 'react';

export interface EditorKeyActions {
  hold: (on: boolean) => void;
  sideBySide: () => void;
  split: () => void;
  /** Picks the nth tool (0-based). */
  tool: (index: number) => void;
  heal: () => void;
  help: () => void;
  clipping: () => void;
  crop: () => void;
  masks: () => void;
  overlay: () => void;
  remove: () => void;
  undo: () => void;
  redo: () => void;
  copy: () => void;
  paste: () => void;
  /** Zooms in (1), out (−1) or back to fit (0). */
  zoom: (step: 1 | -1 | 0) => void;
  escape: () => void;
}

/** Text fields own their keys; range inputs and buttons do not. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  return target.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes((target as HTMLInputElement).type);
}

/** Handlers for the editor root's onKeyDown and onKeyUp. Every key stops at the editor (Quick Look behind it must not page), except Tab. */
export function useEditorKeys(a: EditorKeyActions) {
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== 'Tab') e.stopPropagation();
      if (typing(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      let handled = true;
      if (e.key === '\\') {
        if (!e.repeat) a.hold(true);
      } else if (e.key === 'Escape') a.escape();
      else if (mod && key === 'z') (e.shiftKey ? a.redo : a.undo)();
      else if (mod && key === 'y') a.redo();
      else if (mod && key === 'c' && !window.getSelection()?.toString()) a.copy();
      else if (mod && key === 'v') a.paste();
      else if (mod || e.altKey) handled = false;
      else if (e.key === '?') a.help();
      else if (e.key === '+' || e.key === '=') a.zoom(1);
      else if (e.key === '-') a.zoom(-1);
      else if (e.key === '0') a.zoom(0);
      else if (/^[1-8]$/.test(e.key)) a.tool(Number(e.key) - 1);
      else if (key === 'y') a.sideBySide();
      else if (key === 's') a.split();
      else if (key === 'h') a.heal();
      else if (key === 'j') a.clipping();
      else if (key === 'c') a.crop();
      else if (key === 'm') a.masks();
      else if (key === 'o') a.overlay();
      else if (e.key === 'Delete' || e.key === 'Backspace') a.remove();
      else handled = false;
      if (handled) e.preventDefault();
    },
    [a],
  );
  const onKeyUp = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === '\\') a.hold(false);
    },
    [a],
  );
  return { onKeyDown, onKeyUp };
}
