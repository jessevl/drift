/**
 * @file code.tsx
 * @description The code block (`Code` / `code`, props `{ nodeType, language }`): one element of text whose
 * lines are `\n`, made by ``` with Space or a ``` fence with a language and Enter. Enter adds a line that copies the current line's
 * indent; Tab indents (two spaces at the caret, or every line a selection touches) and Shift+Tab takes one indent off each line
 * (plugins/code/codeText, shared). It is left by Shift+Enter, by Enter on two empty lines at its end (they go) and by ArrowDown at
 * its very end; Backspace at the start of an empty one makes it a paragraph. Its corner holds the free-text "Code language" field
 * and "Copy code" (on hover and focus, always on touch screens). The AI menu leaves it alone.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import { useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { Editor, Node, Range, Transforms, type Path, type Point } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';
import { indentEdits, leavesOnEnter, newLineAt } from '@/editor/plugins/code/codeText';
import { Check, Copy } from '@/items/icons/lucide';
import type { ContentElement } from '../types';
import type { KeyContext, TextBlockDef, TextRenderProps } from './contract';
import { toParagraph } from './behaviours';

/** Keeps presses and keys in the field and the button from reaching the editor underneath. */
const keepOut = (event: SyntheticEvent) => event.stopPropagation();

function CodeView({ attributes, children, element }: TextRenderProps) {
  // Slate interop: Drift does not augment Slate's editor type (its types are read through guards, see types.ts), so the React editor is named here.
  const editor = useSlateStatic() as ReactEditor & Editor;
  const readOnly = useReadOnly();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const language = typeof element.props?.language === 'string' ? element.props.language : '';

  const setLanguage = (next: string) => Transforms.setNodes<ContentElement>(editor, { props: { ...element.props, language: next } }, { at: ReactEditor.findPath(editor, element) });

  const copy = () => {
    void navigator.clipboard?.writeText(Node.string(element)).then(() => {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    });
  };

  // Enter or Escape in the field goes back to the end of the code.
  const onLabelKey = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    const path = ReactEditor.findPath(editor, element);
    ReactEditor.focus(editor);
    Transforms.select(editor, Editor.end(editor, path));
  };

  return (
    <div {...attributes} data-element-type={element.type} className="en-code" data-language={language || undefined}>
      <div className="en-code-tools" contentEditable={false} onMouseDown={keepOut} onPointerDown={keepOut} onTouchStart={keepOut} onClick={keepOut}>
        {readOnly ? (
          language ? <span className="en-code-language">{language}</span> : null
        ) : (
          <input
            className="en-code-language"
            aria-label="Code language"
            placeholder="Language"
            value={language}
            maxLength={24}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            onChange={(event) => setLanguage(event.target.value)}
            onKeyDown={onLabelKey}
            onKeyUp={keepOut}
          />
        )}
        <button type="button" className="en-code-copy" aria-label={copied ? 'Copied' : 'Copy code'} onClick={copy}>
          {copied ? <Check className="pointer-events-none h-4 w-4" aria-hidden="true" /> : <Copy className="pointer-events-none h-4 w-4" aria-hidden="true" />}
          <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="en-code-text"><code>{children}</code></pre>
    </div>
  );
}

/** The offset of a point in the block's text. */
function offsetIn(editor: Editor, path: Path, point: Point): number {
  return Editor.string(editor, { anchor: Editor.start(editor, path), focus: point }).length;
}

/** The point `offset` characters into the block's text. */
function pointIn(editor: Editor, path: Path, offset: number): Point {
  let left = offset;
  let last = Editor.start(editor, path);
  for (const [leaf, at] of Node.texts(Node.get(editor, path))) {
    const full = path.concat(at);
    if (left <= leaf.text.length) return { path: full, offset: left };
    left -= leaf.text.length;
    last = { path: full, offset: leaf.text.length };
  }
  return last;
}

/** The part of the selection inside the block, as offsets in its text. */
function selectedOffsets(ctx: KeyContext): [number, number] | null {
  const { editor, path } = ctx;
  if (!editor.selection) return null;
  const whole = Editor.range(editor, path);
  const inside = Range.intersection(editor.selection, whole);
  if (!inside) return null;
  const [start, end] = Range.edges(inside);
  return [offsetIn(editor, path, start), offsetIn(editor, path, end)];
}

/** Tab and Shift+Tab: the edits of codeText, applied last first so every offset stays valid. */
function tab(ctx: KeyContext, outdent: boolean): boolean {
  const offsets = selectedOffsets(ctx);
  if (!offsets) return true;
  const text = Node.string(ctx.block);
  for (const edit of indentEdits(text, offsets[0], offsets[1], outdent)) {
    const at = pointIn(ctx.editor, ctx.path, edit.at);
    if (edit.remove > 0) Transforms.delete(ctx.editor, { at, distance: edit.remove, unit: 'character' });
    if (edit.insert) Transforms.insertText(ctx.editor, edit.insert, { at: pointIn(ctx.editor, ctx.path, edit.at) });
  }
  return true;
}

/** Enter: a new line with the current line's indent; on two empty lines at the end the code is left (and they go). */
function enter(ctx: KeyContext): boolean {
  const offsets = selectedOffsets(ctx);
  const text = Node.string(ctx.block);
  const at = offsets ? offsets[0] : text.length;
  if (leavesOnEnter(text, at)) {
    Transforms.delete(ctx.editor, { at: pointIn(ctx.editor, ctx.path, text.length), distance: 2, unit: 'character', reverse: true });
    ctx.leave();
    return true;
  }
  Transforms.insertText(ctx.editor, newLineAt(text, at));
  return true;
}

const leave = (ctx: KeyContext): boolean => {
  ctx.leave();
  return true;
};

export const code: TextBlockDef = {
  kind: 'text',
  type: 'Code',
  element: 'code',
  defaultProps: () => ({ nodeType: 'block', language: '' }),
  Render: CodeView,
  keys: {
    enter,
    softBreak: leave,
    arrowDownAtEnd: leave,
    tab,
    // Only an empty code block becomes a paragraph; one with text joins the block above like any line (Yoopta's merge).
    backspaceAtStart: (ctx) => Node.string(ctx.block) === '' && toParagraph(ctx),
  },
  shortcuts: { literal: true, space: /^```$/, enter: /^```([\w+#.-]*)$/, propsOf: (match) => ({ language: match[1] ?? '' }) },
  slash: { title: 'Code', description: 'Code that keeps its spaces and lines', group: 'Blocks', icon: 'line:code', shortcut: '```', aliases: ['code', 'snippet', 'pre', 'fence', 'monospace', 'script'] },
};
