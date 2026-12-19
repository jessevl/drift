/**
 * @file LinePlaceholder.tsx
 * @description The hint on an empty line: "Type / for blocks, @ to link" on the empty text line the
 * caret is in while the page has the focus, and on the first line of an empty page (a new page) even while the caret is still in
 * the title. It is drawn by CSS from `data-placeholder` on the line's text (chrome.css), the attribute Yoopta's hint carries too,
 * so the page specs find it; Slate's own placeholder (only for a wholly empty editor) is not used. A word a phone
 * keyboard is still composing is on screen before it is in Slate's text: the hint goes as soon as the line shows any text.
 * Used by: PageChrome.
 */
import { useEffect } from 'react';
import { Node, type Editor } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';
import { hintLine } from './lineHint';
import { watchEditor } from './withInsertUi';

const LINE_HINT = 'Type / for blocks, @ to link';

/** Whether a line's text box shows any text (the zero-width mark of an empty line does not count). */
const showsText = (element: HTMLElement) => (element.textContent ?? '').replace(/\uFEFF/g, '') !== '';

export function LinePlaceholder() {
  // Slate interop: Drift does not augment Slate's editor type, so the React editor is named here.
  const editor = useSlateStatic() as Editor & ReactEditor;

  useEffect(() => {
    let marked: HTMLElement | null = null;
    let frame = 0;
    const mark = (leaf: HTMLElement | null) => {
      if (leaf === marked) return;
      marked?.removeAttribute('data-placeholder');
      leaf?.setAttribute('data-placeholder', LINE_HINT);
      marked = leaf;
    };
    const place = () => {
      const path = hintLine(editor, ReactEditor.isFocused(editor));
      let leaf: HTMLElement | null = null;
      try {
        if (path) leaf = ReactEditor.toDOMNode(editor, Node.get(editor, path)).querySelector<HTMLElement>('[data-slate-leaf]');
      } catch {
        leaf = null; // The line is not drawn yet; the next change places the hint.
      }
      mark(leaf && !showsText(leaf) ? leaf : null);
    };
    // After the change is drawn: a new line has no element until React has rendered it.
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const typed = () => {
      if (marked && showsText(marked)) mark(null);
    };
    let root: HTMLElement;
    try {
      root = ReactEditor.toDOMNode(editor, editor);
    } catch {
      return;
    }
    const stop = watchEditor(editor, later);
    root.addEventListener('focus', later);
    root.addEventListener('blur', later);
    for (const type of ['input', 'compositionupdate']) root.addEventListener(type, typed);
    later();
    return () => {
      stop();
      cancelAnimationFrame(frame);
      root.removeEventListener('focus', later);
      root.removeEventListener('blur', later);
      for (const type of ['input', 'compositionupdate']) root.removeEventListener(type, typed);
      mark(null);
    };
  }, [editor]);

  return null;
}
