/**
 * @file CommentTool.tsx
 * @description The Word editor's Comment tool: a popover that quotes the selected text (or the paragraph the caret is in) and takes the comment, then adds it to the document under the signed-in person's name through the editor's comment API. The comment then shows in the editor's comment margin and in the side panel's Comments.
 * Used by: DocxTools.
 */
import { useEffect, useState } from 'react';
import type { DocxEditorRef, DocxSelectionInfo } from '@betteroffice/docx-react';
import { toastError } from '@frameer/components';
import { useAuthStore } from '@/stores/authStore';
import { MenuField, PopoverButtons } from './menu';
import { MOD } from './menuKit';
import { ToolPopover } from './parts';

/** The quote shown above the field: the selection, else the start of the paragraph. */
function quoteOf(info: DocxSelectionInfo | null): string {
  const text = (info?.selectedText || info?.paragraphText || '').trim();
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

function CommentForm({ api, close }: { api: DocxEditorRef | null; close: () => void }) {
  const [info, setInfo] = useState<DocxSelectionInfo | null | undefined>(undefined);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // The selection is read once, when the popover opens (the focus has left the document by then, the selection has not).
  useEffect(() => {
    let live = true;
    void api?.readSelectionInfo().then((next) => live && setInfo(next));
    return () => {
      live = false;
    };
  }, [api]);
  const add = async () => {
    const body = text.trim();
    if (!api || !body || !info?.paraId) return;
    setBusy(true);
    const author = useAuthStore.getState().user?.name || 'Drift user';
    const base = { paraId: info.paraId, text: body, author };
    const search = info.selectedText?.trim();
    // A selection that runs past its paragraph is not found by search: the comment then anchors to the whole paragraph.
    const id = (search ? await api.insertComment({ ...base, search }) : null) ?? (await api.insertComment(base));
    setBusy(false);
    if (id === null) return toastError('The comment could not be added here.');
    close();
  };
  const quote = quoteOf(info ?? null);
  return (
    <form
      className="flex flex-col gap-2.5 p-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      {quote ? <p className="m-0 line-clamp-2 rounded-[var(--radius-glyph)] bg-[var(--paper-2)] px-2.5 py-1.5 text-[12.5px] text-[var(--ink-2)]">“{quote}”</p> : null}
      <MenuField label="Comment" placeholder="Add a comment" value={text} onChange={setText} autoFocus onEnter={() => void add()} />
      <PopoverButtons cancel={close} ok={() => void add()} okLabel="Comment" okDisabled={busy || !text.trim() || !info?.paraId} />
    </form>
  );
}

export function CommentTool({ api, disabled }: { api: DocxEditorRef | null; disabled: boolean }) {
  return (
    <ToolPopover label="Comment" icon="comment" bare keys={`${MOD} Alt M`} role="dialog" panelClass="w-[320px]" disabled={disabled} testId="docx-comment-tool">
      {(close) => <CommentForm api={api} close={close} />}
    </ToolPopover>
  );
}
