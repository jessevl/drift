/**
 * @file divider.tsx
 * @description The divider: a void block drawn as a rule, made by `---` (or `***`, `___`) and Enter; the emptied line stays under it
 * with the caret. Its stored value is the element Yoopta's divider plugin writes.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import { newId } from '../ids';
import type { VoidBlockDef } from './contract';

function DividerView() {
  // 24 px above and below the rule (the room is the block's, so it is all the click target).
  return (
    <div className="py-6">
      <hr className="m-0 border-0 border-t border-[var(--color-border-default)]" />
    </div>
  );
}

export const divider: VoidBlockDef = {
  kind: 'void',
  type: 'Divider',
  element: 'divider',
  // The stored color is Yoopta's default, so every stored divider has the same shape.
  emptyValue: () => [{ id: newId(), type: 'divider', props: { nodeType: 'void', theme: 'solid', color: '#EFEFEE' }, children: [{ text: '' }] }],
  Render: DividerView,
  shortcuts: { enter: /^(?:-{3,}|\*{3,}|_{3,})$/, words: ['---', 'divider', 'line'] },
  slash: { title: 'Divider', description: 'Visual separator', group: 'Blocks', icon: 'minus', aliases: ['hr', 'rule', 'line', 'separator'] },
};
