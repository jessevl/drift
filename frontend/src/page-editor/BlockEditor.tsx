/**
 * @file BlockEditor.tsx
 * @description A whole page in one Slate editor and one contenteditable: the nodes from the adapter, the block behaviour
 * (withBlocks), undo and redo (slate-history; slate-react binds Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z), Tab and Shift+Tab (each block
 * type's own `tab`), and the mark keys (Cmd/Ctrl with B, I, U, E, and Shift+S for strikethrough). Arrow keys,
 * selection across blocks and the phone keyboard are the browser's own, since the caret never changes element. On Android the
 * keyboard catch follows the editable (KeyboardCatch).
 *
 * Ported from harbour@2e8cf12:frontend/src/features/mail/ComposeEditor.tsx (the editor stack and the key handling).
 * Used by: PageSurface.
 */
import { useLayoutEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Descendant, Editor } from 'slate';
import { Editable, Slate, type ReactEditor } from 'slate-react';
import { arrowDownAtEnd, indentBlocks, toggleMark } from './commands';
import { createBlockEditor } from './createBlockEditor';
import { KeyboardCatch } from './KeyboardCatch';
import { ToggleFolding } from './blocks/ToggleFolding';
import { ElementView, LeafView } from './render';
import { readDomSelection } from './text/clipboard/copy';
import type { MarkKind } from './types';
import './page-editor.css';
import './blocks/blocks.css';

interface Props {
  initialValue: Descendant[];
  /** The editor to mount (one is made when not given). */
  editor?: Editor & ReactEditor;
  /** The editor, once its first render is on the page (the tests read the document from it). */
  onMount?: (editor: Editor) => void;
  /** Called after every change to the document (not to the selection alone). */
  onValueChange?: (value: Descendant[]) => void;
  label?: string;
  readOnly?: boolean;
  placeholder?: string;
  testId?: string;
  /** Rendered inside the editor's Slate context, after the editable (helpers that need the editor). */
  children?: ReactNode;
}

/** Cmd on a Mac, Ctrl elsewhere, with the pages' mark keys. */
function markOf(event: KeyboardEvent): MarkKind | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (event.shiftKey) return key === 's' ? 'strike' : null;
  return ({ b: 'bold', i: 'italic', u: 'underline', e: 'code' } as const)[key as 'b'] ?? null;
}

export function BlockEditor({ initialValue, editor: given, onMount, onValueChange, label = 'Page content', readOnly = false, placeholder, testId = 'page-editor', children }: Props) {
  // Made once: the editor owns the document from here, and its initial value is read once.
  const [editor] = useState(() => given ?? createBlockEditor());
  const [value] = useState(initialValue);

  useLayoutEffect(() => {
    onMount?.(editor);
    // Only the first mount is reported.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A key that belongs to a word being composed (an IME's Tab or arrows picking a candidate) is the IME's: no indent, no mark, no
    // leaving a code block.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (indentBlocks(editor, event.shiftKey)) event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && arrowDownAtEnd(editor)) {
      event.preventDefault();
      return;
    }
    const mark = markOf(event);
    if (mark) {
      event.preventDefault();
      // slate-react takes the browser's selection in on a throttle: a Shift+Arrow just before the key was not in it yet (a word in a
      // table cell came out bold one letter short). The mark goes on what the browser shows selected.
      readDomSelection(editor);
      toggleMark(editor, mark);
    }
  };

  return (
    <Slate editor={editor} initialValue={value} onValueChange={onValueChange}>
      <Editable
        aria-label={label}
        aria-multiline="true"
        className="en-page"
        data-testid={testId}
        renderElement={ElementView}
        renderLeaf={LeafView}
        onKeyDown={onKeyDown}
        readOnly={readOnly}
        placeholder={placeholder}
        spellCheck
      />
      <KeyboardCatch />
      <ToggleFolding />
      {children}
    </Slate>
  );
}
