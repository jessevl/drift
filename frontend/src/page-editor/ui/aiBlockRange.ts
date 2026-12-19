/**
 * @file aiBlockRange.ts
 * @description The AI menu over selected whole blocks: what the menu needs to float its AI button above them
 * (`watchRange`, `rangeStart`), ending the block selection with the editor's, and the targets that read the
 * block selection. What the menu works on is, first, the selected blocks (whole), then the browser's selection (read fresh, since
 * slate-react takes it in on a throttle), then on a phone the block at the caret; the block menu's "AI ▸" works on its block, or on
 * every selected block when its block is one of them.
 * Used by: PageSurface.
 */
import type { Editor } from 'slate';
import type { ReactEditor } from 'slate-react';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { readDomSelection } from '../text/clipboard/copy';
import { blockIndex, runIds } from './blockOps';
import { blockSelectionOf } from './blockSelection';
import { isPhoneSelection } from './phoneSelection';

export function withBlockRange(host: AiPageHost, editor: Editor): AiPageHost {
  const store = blockSelectionOf(editor);
  const selectedIds = (): string[] | null => {
    const run = store.run();
    return run ? runIds(editor, run) : null;
  };
  return {
    ...host,
    target: (caretBlock) => {
      const selected = selectedIds();
      if (selected && host.blocksTarget) return host.blocksTarget(selected);
      // Slate interop: the page's editor is a React editor; Drift does not augment Slate's editor type.
      readDomSelection(editor as ReactEditor);
      return host.target(caretBlock);
    },
    handleTarget: (blockId) => {
      const run = store.run();
      const index = blockIndex(editor, blockId);
      const ids = run && index >= run.from && index <= run.to ? runIds(editor, run) : [blockId];
      return host.blocksTarget?.(ids) ?? null;
    },
    endSelection: () => {
      store.clear();
      host.endSelection();
    },
    watchRange: (onChange) => store.subscribe(onChange),
    // A phone's selection has the AI pill in its bar instead.
    rangeStart: () => (isPhoneSelection(editor) ? null : store.firstElement()),
  };
}
