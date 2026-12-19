/**
 * @file LinkEditor.tsx
 * @description The small card that makes or changes a link: a field for the address under the selected text (Cmd/Ctrl+K, the format
 * bar's Link button, "Edit" on a link's card), Enter or "Apply" to link, "Remove link" on a link that exists, Escape to leave it as
 * it was. The text keeps its selection while the field has the focus, and the caret goes back to the page when the card closes.
 * Used by: useTextChrome.
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Editor, Range, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';
import { refocus } from '../keyHold';
import { LINK_EDITOR_WIDTH, linkUrlOf, unwrapLink, wrapLink, type LinkEdit } from './links';


/** The address as stored: a web address as typed (with `https://` when it starts with `www.`), an item link as `/i/<id>`. */
function normalized(value: string): string {
  const trimmed = value.trim();
  return linkUrlOf(trimmed) ?? (/^[^\s/]+\.[a-z]{2,}(?:\/\S*)?$/i.test(trimmed) ? `https://${trimmed}` : trimmed);
}

interface Props {
  editor: Editor & ReactEditor;
  edit: LinkEdit;
  onClose: () => void;
}

export function LinkEditor({ editor, edit, onClose }: Props) {
  const [value, setValue] = useState(edit.url);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  /** Back to the page, with the text selected as it was (or the caret after the new link). */
  const back = (select: Range | null) => {
    onClose();
    if (select && Editor.hasPath(editor, select.anchor.path) && Editor.hasPath(editor, select.focus.path)) Transforms.select(editor, select);
    refocus(editor);
  };

  const apply = (event?: FormEvent) => {
    event?.preventDefault();
    const url = normalized(value);
    if (url === '') return remove();
    Transforms.select(editor, edit.range);
    wrapLink(editor, url);
    back(editor.selection);
  };

  const remove = () => {
    if (edit.link) unwrapLink(editor, edit.link);
    back(edit.link ? null : edit.range);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    back(edit.range);
  };

  const button = 'h-8 shrink-0 rounded-full px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
  return createPortal(
    <form
      data-testid="link-editor"
      role="dialog"
      aria-label={edit.link ? 'Edit link' : 'Add a link'}
      onSubmit={apply}
      onKeyDown={onKeyDown}
      style={{ top: edit.top, left: edit.left, width: LINK_EDITOR_WIDTH }}
      className="float-surface fixed z-[9999] flex max-w-[calc(100vw-16px)] flex-col gap-2 rounded-[var(--radius-card)] p-2"
    >
      <input
        ref={input}
        type="text"
        inputMode="url"
        aria-label="Link address"
        placeholder="Paste or type a link"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={(event) => {
          // A click elsewhere on the page closes the card and leaves the text as it was.
          if (!(event.relatedTarget instanceof Node && event.currentTarget.form?.contains(event.relatedTarget))) onClose();
        }}
        className="h-9 w-full rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      />
      <div className="flex justify-end gap-2">
        {edit.link ? (
          <button type="button" onClick={remove} className={`${button} text-[var(--ink)] hover:bg-[var(--hover)]`}>
            Remove link
          </button>
        ) : null}
        <button type="submit" className={`${button} bg-[var(--color-button-primary-bg)] text-[var(--color-button-primary-text)] hover:bg-[var(--color-button-primary-bg-hover)]`}>
          Apply
        </button>
      </div>
    </form>,
    document.body,
  );
}
