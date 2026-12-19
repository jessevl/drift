/**
 * @file tableOfContents.tsx
 * @description The table of contents (`TableOfContents` / `table-of-contents`, a void block): the
 * page's non-empty headings, live as they are typed, indented by level; choosing one scrolls the page to it and puts the caret at
 * its start. With no heading it says how to get one. It redraws only when a heading's text, level or order changes.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import { useMemo } from 'react';
import { Editor, Node, Transforms } from 'slate';
import { ReactEditor, useSlateSelector } from 'slate-react';
import { HashIcon, TableOfContentsIcon } from '@frameer/components/common/Icons';
import { isBlockElement, isVoidBlock } from '../types';
import type { VoidBlockDef } from './contract';
import { useVoidEditor, voidValue } from './voidBlock';

const LEVELS: Record<string, 1 | 2 | 3> = { HeadingOne: 1, HeadingTwo: 2, HeadingThree: 3 };
const INDENT = { 1: 'pl-2', 2: 'pl-6', 3: 'pl-10' } as const;
const WEIGHT = { 1: 'font-semibold', 2: 'font-medium', 3: 'font-normal' } as const;

/** The page's headings with text, as one JSON string so the view redraws only when one of them changes. */
function headingsOf(editor: Editor): string {
  const out: Array<[id: string, level: 1 | 2 | 3, text: string]> = [];
  for (const node of editor.children) {
    if (!isBlockElement(node) || isVoidBlock(node)) continue;
    const level = LEVELS[node.blockType];
    const text = level ? Node.string(node).trim() : '';
    if (level && text) out.push([node.blockId, level, text]);
  }
  return JSON.stringify(out);
}

function TableOfContentsView() {
  const { editor } = useVoidEditor();
  const shape = useSlateSelector(headingsOf);
  const items = useMemo(() => (JSON.parse(shape) as Array<[string, 1 | 2 | 3, string]>).map(([id, level, text]) => ({ id, level, text })), [shape]);

  const go = (blockId: string) => {
    const index = editor.children.findIndex((node) => isBlockElement(node) && node.blockId === blockId);
    if (index < 0) return;
    const element = ReactEditor.toDOMNode(editor, Node.get(editor, [index]));
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    Transforms.select(editor, Editor.start(editor, [index]));
    // A press keeps the focus in the page (onMouseDown); from the keyboard it is on the button, which Slate counts as the
    // editor's own focus, so focus() alone would leave it there.
    if (document.activeElement !== ReactEditor.toDOMNode(editor, editor)) {
      ReactEditor.blur(editor);
      ReactEditor.focus(editor);
    }
  };

  return (
    <div className="my-2 rounded-[var(--radius-list)] bg-[var(--paper-2)] p-4" data-testid="table-of-contents">
      <div className="mb-2 flex items-center gap-2 border-b border-[var(--line)] pb-2">
        <TableOfContentsIcon className="h-4 w-4 text-[var(--ink-2)]" />
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Table of Contents</span>
      </div>
      {items.length > 0 ? (
        <nav aria-label="Table of contents" className="flex flex-col gap-0.5">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              // Not up to the editor's click, which would select the whole contents block over the caret just placed.
              onClick={(event) => {
                event.stopPropagation();
                go(item.id);
              }}
              className={`flex min-h-8 w-full items-center gap-2 rounded-[10px] py-1 pr-2 text-left text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] [@media(pointer:coarse)]:min-h-11 ${INDENT[item.level]} ${WEIGHT[item.level]}`}
            >
              <HashIcon className="h-3 w-3 flex-none text-[var(--ink-3)]" />
              <span className="truncate">{item.text}</span>
            </button>
          ))}
        </nav>
      ) : (
        <p className="m-0 py-3 text-center text-sm text-[var(--ink-2)]">Add headings to your document to generate a table of contents.</p>
      )}
    </div>
  );
}

export const tableOfContents: VoidBlockDef = {
  kind: 'void',
  type: 'TableOfContents',
  element: 'table-of-contents',
  emptyValue: () => voidValue('table-of-contents', {}),
  Render: TableOfContentsView,
  shortcuts: { words: ['toc'] },
  slash: { title: 'Table of Contents', description: 'Navigate document headings', group: 'Blocks', icon: 'tableOfContents', aliases: ['toc', 'contents', 'outline'] },
};
