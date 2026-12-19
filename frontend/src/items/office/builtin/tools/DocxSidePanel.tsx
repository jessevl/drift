/**
 * @file DocxSidePanel.tsx
 * @description The Word editor's pages in Drift's side panel, beside Info: Outline (the document's headings, indented by level; a click scrolls to one) and Comments (the Review part: previous and next change, accept, reject, accept all; then each comment with its author, date, text and replies, Resolve and a reply field; a click scrolls to it). Both re-read the document after each change.
 * Used by: DocxPane.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DocxEditorRef } from '@betteroffice/docx-react';
import { toastError } from '@frameer/components';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { useAuthStore } from '@/stores/authStore';
import { useOfficePanelStore } from '@/stores/officePanelStore';
import { commentText, type CommentLike } from './commentText';
import { MenuField } from './menu';
import { FOCUS_RING } from './menuKit';
import { useCommandState } from './useCommandState';
import type { DocxStore } from '../boContract';

const TABS = [
  { id: 'outline', label: 'Outline' },
  { id: 'comments', label: 'Comments' },
];

/** Subscribes to the document's changes (the pane reports them). */
export type ChangeSubscribe = (listener: () => void) => () => void;

interface Heading {
  paraId: string;
  level: number;
  text: string;
}

function useHeadings(api: DocxEditorRef, subscribe: ChangeSubscribe): Heading[] {
  const [headings, setHeadings] = useState<Heading[]>([]);
  useEffect(() => {
    let live = true;
    const read = () =>
      void api.readParagraphs({ story: 'body', view: 'accepted' }).then((result) => {
        if (!live || !result.ok) return;
        setHeadings(result.paragraphs.flatMap((p) => (typeof p.outlineLevel === 'number' && p.text.trim() ? [{ paraId: p.paraId, level: p.outlineLevel, text: p.text.trim() }] : [])));
      });
    read();
    const stop = subscribe(read);
    return () => {
      live = false;
      stop();
    };
  }, [api, subscribe]);
  return headings;
}

function Outline({ api, subscribe }: { api: DocxEditorRef; subscribe: ChangeSubscribe }) {
  const headings = useHeadings(api, subscribe);
  if (headings.length === 0) return <p className="px-1 text-[13px] text-[var(--ink-2)]">Headings in the document appear here.</p>;
  return (
    <nav aria-label="Outline" className="flex flex-col">
      {headings.map((heading) => (
        <button
          key={heading.paraId}
          type="button"
          onClick={() => void api.scrollToParagraph(heading.paraId)}
          className={`truncate rounded-[var(--radius-glyph)] py-1.5 pr-2 text-left text-[13px] hover:bg-[var(--hover)] ${heading.level === 0 ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-2)]'} ${FOCUS_RING}`}
          style={{ paddingLeft: 8 + Math.min(heading.level, 5) * 14 }}
        >
          {heading.text}
        </button>
      ))}
    </nav>
  );
}

function ReviewButton({ icon, label, onClick, disabled }: { icon: LineName; label: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={`flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-40 ${FOCUS_RING}`}>
      <LineIcon name={icon} size={16} inherit />
    </button>
  );
}

function Review({ store }: { store: DocxStore }) {
  const prev = useCommandState(store, (s) => s.getState('reviewPrevious').enabled, false);
  const next = useCommandState(store, (s) => s.getState('reviewNext').enabled, false);
  const accept = useCommandState(store, (s) => s.getState('reviewAccept').enabled, false);
  const reject = useCommandState(store, (s) => s.getState('reviewReject').enabled, false);
  const any = prev || next || accept || reject;
  return (
    <section aria-label="Review" className="flex items-center gap-1 rounded-[var(--radius-track)] border border-[var(--line)] bg-[var(--paper-2)] px-2 py-1.5">
      <span className="flex-1 pl-1 text-[13px] font-semibold text-[var(--ink)]">Review</span>
      <ReviewButton icon="chevronleft" label="Previous change" disabled={!prev} onClick={() => void store.execute('reviewPrevious', null)} />
      <ReviewButton icon="chevronright" label="Next change" disabled={!next} onClick={() => void store.execute('reviewNext', null)} />
      <ReviewButton icon="check" label="Accept change" disabled={!accept} onClick={() => void store.execute('reviewAccept', null)} />
      <ReviewButton icon="close" label="Reject change" disabled={!reject} onClick={() => void store.execute('reviewReject', null)} />
      <button
        type="button"
        disabled={!any}
        onClick={() => void store.execute('selectAll', null).then(() => store.execute('reviewAccept', null))}
        className={`h-8 rounded-full px-3 text-[12.5px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] disabled:opacity-40 ${FOCUS_RING}`}
      >
        Accept all
      </button>
    </section>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || '?';

function when(date: string | undefined): string {
  if (!date) return '';
  const at = new Date(date);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function CommentCard({ api, comment, replies, onChange }: { api: DocxEditorRef; comment: CommentLike; replies: CommentLike[]; onChange: () => void }) {
  const [reply, setReply] = useState('');
  const resolved = comment.done === true || comment.status === 'resolved';
  const send = async () => {
    const text = reply.trim();
    if (!text) return;
    const id = await api.insertCommentReply(comment.id, text, useAuthStore.getState().user?.name || 'Drift user');
    if (id === null) return toastError('The reply could not be added.');
    setReply('');
    onChange();
  };
  return (
    <article className={`flex flex-col gap-2 rounded-[var(--radius-track)] border border-[var(--line)] bg-[var(--paper)] p-3 ${resolved ? 'opacity-60' : ''}`}>
      {[comment, ...replies].map((entry, index) => (
        <div key={entry.id} className={`flex gap-2.5 ${index > 0 ? 'border-t border-[var(--line)] pt-2' : ''}`}>
          <span aria-hidden="true" className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-[var(--paper-3)] text-[11px] font-semibold text-[var(--ink-2)]">
            {entry.initials || initials(entry.author)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="truncate text-[13px] font-semibold text-[var(--ink)]">{entry.author}</span>
              <span className="text-[11.5px] text-[var(--ink-2)]">{when(entry.date)}</span>
            </div>
            <button type="button" onClick={() => void api.scrollToComment(comment.id)} className={`block w-full whitespace-pre-wrap text-left text-[13px] text-[var(--ink)] ${FOCUS_RING}`}>
              {commentText(entry)}
            </button>
          </div>
        </div>
      ))}
      {resolved ? (
        <p className="text-[12px] text-[var(--ink-2)]">Resolved</p>
      ) : (
        <div className="flex items-center gap-1.5">
          <MenuField label="Reply" placeholder="Reply" value={reply} onChange={setReply} onEnter={() => void send()} />
          <button
            type="button"
            onClick={() => {
              api.resolveComment(comment.id);
              onChange();
            }}
            className={`h-8 flex-none rounded-full border border-[var(--line-2)] px-3 text-[12.5px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] ${FOCUS_RING}`}
          >
            Resolve
          </button>
        </div>
      )}
    </article>
  );
}

function Comments({ api, store, subscribe }: { api: DocxEditorRef; store: DocxStore; subscribe: ChangeSubscribe }) {
  const [comments, setComments] = useState<CommentLike[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const read = () => setComments(api.getComments());
    read();
    return subscribe(read);
  }, [api, subscribe, tick]);
  const top = comments.filter((comment) => comment.parentId === undefined);
  const refresh = () => setTick((n) => n + 1);
  return (
    <div className="flex flex-col gap-3">
      <Review store={store} />
      {top.length === 0 ? <p className="px-1 text-[13px] text-[var(--ink-2)]">No comments yet. Select text and use Comment in the tool row to add one.</p> : null}
      {top.map((comment) => (
        <CommentCard key={comment.id} api={api} comment={comment} replies={comments.filter((reply) => reply.parentId === comment.id)} onChange={refresh} />
      ))}
    </div>
  );
}

/** Registers the Outline and Comments pages while the Word editor is open, and draws them into the side panel. */
export function DocxSidePanel({ api, store, subscribe }: { api: DocxEditorRef | null; store: DocxStore | null; subscribe: ChangeSubscribe }) {
  const targets = useOfficePanelStore((s) => s.targets);
  useEffect(() => {
    useOfficePanelStore.getState().open(TABS);
    return () => useOfficePanelStore.getState().close();
  }, []);
  if (!api || !store) return null;
  const outline = targets.outline;
  const comments = targets.comments;
  return (
    <>
      {outline ? createPortal(<Outline api={api} subscribe={subscribe} />, outline) : null}
      {comments ? createPortal(<Comments api={api} store={store} subscribe={subscribe} />, comments) : null}
    </>
  );
}
