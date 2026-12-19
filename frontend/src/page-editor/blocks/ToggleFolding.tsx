/**
 * @file ToggleFolding.tsx
 * @description Hides the bodies of closed toggles: a style rule per hidden block, by its id, so no block has to draw again when a
 * toggle opens or closes, or when a line is typed (the rule changes only when the set of hidden blocks does). Which blocks are
 * hidden is Drift's rule (plugins/toggle/folding), with each toggle's open state from this device (togglePrefs).
 * Used by: BlockEditor.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { useSlateSelector } from 'slate-react';
import { hiddenBlockIds } from '@/editor/plugins/toggle/folding';
import { isToggleOpen, subscribeToggles } from '@/editor/plugins/toggle/togglePrefs';
import { isBlockElement } from '../types';

/** The page's blocks as the folding rule reads them, as one string that changes only when an id, type or depth does. */
function outline(children: readonly unknown[]): string {
  let out = '';
  for (const node of children) if (isBlockElement(node)) out += `${node.blockId}\u0001${node.blockType}\u0001${node.depth}\u0002`;
  return out;
}

/** A counter that moves whenever a toggle is opened or closed anywhere. */
let version = 0;
const subscribe = (listener: () => void) =>
  subscribeToggles(() => {
    version += 1;
    listener();
  });

export function ToggleFolding() {
  const shape = useSlateSelector((editor) => (editor.children.some((node) => isBlockElement(node) && node.blockType === 'Toggle') ? outline(editor.children) : ''));
  const prefs = useSyncExternalStore(subscribe, () => version);
  const css = useMemo(() => {
    void prefs;
    if (shape === '') return '';
    const blocks = shape
      .split('\u0002')
      .filter(Boolean)
      .map((line) => {
        const [id = '', type = '', depth = '0'] = line.split('\u0001');
        return { id, type, depth: Number(depth) };
      });
    const hidden = [...hiddenBlockIds(blocks, isToggleOpen)];
    return hidden.length === 0 ? '' : `${hidden.map((id) => `.en-page [data-yoopta-block-id="${CSS.escape(id)}"]`).join(',')}{display:none}`;
  }, [shape, prefs]);
  return css ? <style data-testid="toggle-folding">{css}</style> : null;
}
