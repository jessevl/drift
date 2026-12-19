/**
 * @file withText.ts
 * @description The text behaviour of the page's one editor that is not about blocks: the clipboard (a paste, a drop and a copy go
 * through clipboard/paste and clipboard/copy), the inline Markdown marks
 * applied when a word ends (`**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, on Space or `. , ! ? ; :`), and the typed triggers
 * of the pickers (`@`, `[[`), told to the page's text chrome through its host. Everything goes through Slate's own `insertText`
 * and `insertData`, which both the keyboard and a phone's composition and `beforeinput` reach.
 * Used by: createBlockEditor.
 */
import { Editor, Node, Range, Text, Transforms } from 'slate';
import type { ReactEditor } from 'slate-react';
import { INLINE_MARKDOWN_SHORTCUTS } from '@/editor/plugins/utils/inlineMarkdown';
import { currentBlock } from '../commands';
import { isVoidBlock } from '../types';
import { syncSelection, writeSelection } from './clipboard/copy';
import { pasteData } from './clipboard/paste';

/** What the page around the editor does with a typed trigger (the text chrome registers it while it is mounted). */
export interface TextHost {
  /** Called before `text` goes in at a collapsed caret; true when the host took it (a phone's `@` opens the picker instead). */
  beforeText?: (text: string) => boolean;
  /** Called after `text` went in. */
  afterText?: (text: string) => void;
}

const hosts = new WeakMap<Editor, TextHost>();

export function setTextHost(editor: Editor, host: TextHost | null): void {
  if (host) hosts.set(editor, host);
  else hosts.delete(editor);
}

/** Keys that end a word, which is when an inline shortcut like `**bold**` applies. */
const WORD_ENDS = new Set([' ', '.', ',', '!', '?', ';', ':']);

/** Applies an inline Markdown mark to the text before the caret, then puts `trailing` in unmarked. True when one applied. */
export function applyInlineMark(editor: Editor, trailing: string): boolean {
  const { selection } = editor;
  if (!selection || !Range.isCollapsed(selection)) return false;
  const block = currentBlock(editor)?.[0];
  if (!block || isVoidBlock(block) || block.blockType === 'Code') return false;
  const leaf = Node.get(editor, selection.anchor.path);
  if (!Text.isText(leaf) || (leaf as { code?: boolean }).code) return false;
  const before = leaf.text.slice(0, selection.anchor.offset);
  for (const shortcut of INLINE_MARKDOWN_SHORTCUTS) {
    const match = shortcut.pattern.exec(before);
    const token = match?.[2];
    const content = match?.[3];
    if (!token || !content) continue;
    const path = selection.anchor.path;
    const marks = Object.fromEntries(shortcut.marks.map((mark) => [mark, true]));
    Editor.withoutNormalizing(editor, () => {
      Transforms.delete(editor, { at: { anchor: { path, offset: selection.anchor.offset - token.length }, focus: selection.anchor } });
      // The marked word and the key that ended it, unmarked, so the next letters are plain again.
      Transforms.insertNodes(editor, [{ ...leafMarks(leaf), ...marks, text: content }, { ...leafMarks(leaf), text: trailing }], { select: true });
    });
    editor.marks = null;
    return true;
  }
  return false;
}

/** The marks a leaf carries (its keys but the text), kept on the text the shortcut puts back. */
function leafMarks(leaf: Text): Record<string, unknown> {
  const marks: Record<string, unknown> = { ...leaf };
  delete marks.text;
  return marks;
}

export function withText<T extends Editor & ReactEditor>(editor: T): T {
  const { insertText, insertData, setFragmentData } = editor;

  editor.insertText = (text, options) => {
    const collapsed = editor.selection !== null && Range.isCollapsed(editor.selection) && !options?.at;
    const host = hosts.get(editor);
    if (collapsed && host?.beforeText?.(text)) return;
    if (collapsed && WORD_ENDS.has(text) && applyInlineMark(editor, text)) {
      host?.afterText?.(text);
      return;
    }
    insertText(text, options);
    if (collapsed) host?.afterText?.(text);
  };

  editor.insertData = (data) => {
    if (!pasteData(editor, data)) insertData(data);
  };

  editor.setFragmentData = (data, originEvent) => {
    if (originEvent === 'copy' || originEvent === 'cut') syncSelection(editor);
    if (!writeSelection(editor, data)) setFragmentData(data, originEvent);
  };

  return editor;
}
