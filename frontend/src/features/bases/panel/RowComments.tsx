/**
 * @file RowComments.tsx
 * @description The comment thread of a record in the record panel: comments oldest first with who and when, `@` mentions of members as names and of pages as links, edit and delete on your own, resolve and reopen on any (resolved ones fold under "N resolved"), and a box that sends with ⌘↵. Mentioned members and the people in the thread are notified by the server. Refreshes when the base's threads change (realtime).
 * Used by: the record panel.
 */
import { useCallback, useEffect, useState } from 'react';
import { toastError } from '@frameer/components';
import { addComment, deleteComment, editComment, fetchComments, subscribeToComments, type RowComment } from '@/api/baseConnectedApi';
import { mentionSegments } from '@/items/bases/mentions';
import { itemHref } from '@/items/hrefs';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { relativeTime } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { useCommentCountsStore } from '@/stores/commentCountsStore';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { MentionTextarea } from './MentionTextarea';

const LINK = 'rounded text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const SEND = 'h-8 self-end rounded-full bg-[var(--coral-strong)] px-3.5 text-[13px] font-semibold text-[var(--color-button-primary-text)] hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

function failed(error: unknown, what: string) {
  toastError(error instanceof Error ? error.message : what);
}

function Body({ body }: { body: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-[13px] text-[var(--ink)]">
      {mentionSegments(body).map((segment, index) =>
        segment.kind === 'text' ? (
          <span key={index}>{segment.text}</span>
        ) : segment.kind === 'user' ? (
          <b key={index} className="font-semibold text-[var(--ink)]">
            @{segment.name}
          </b>
        ) : (
          <a key={index} href={itemHref(segment.id)} className="font-medium text-[var(--coral-ink)] underline-offset-2 hover:underline">
            {segment.name}
          </a>
        ),
      )}
    </p>
  );
}

function Author({ id }: { id: string }) {
  const name = usePeopleStore(selectPersonName(id));
  return <span className="font-semibold text-[var(--ink)]">{name}</span>;
}

interface ItemProps {
  comment: RowComment;
  mine: boolean;
  onEdit: (body: string) => Promise<void>;
  onResolve: (resolved: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
}

function CommentItem({ comment, mine, onEdit, onResolve, onDelete }: ItemProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <li className="flex gap-2" data-testid="row-comment">
      <PersonAvatar userId={comment.author} />
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] text-[var(--ink-2)]">
          <Author id={comment.author} /> · {relativeTime(comment.created)}
          {comment.edited ? ' · edited' : ''}
        </p>
        {draft === null ? (
          <Body body={comment.body} />
        ) : (
          <div className="flex flex-col gap-1.5">
            <MentionTextarea label="Edit comment" tokens value={draft} onChange={setDraft} />
            <div className="flex gap-3">
              <button type="button" className={LINK} onClick={() => void onEdit(draft).then(() => setDraft(null))} disabled={draft.trim() === ''}>
                Save
              </button>
              <button type="button" className={LINK} onClick={() => setDraft(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {draft === null ? (
          <div className="mt-0.5 flex gap-3">
            <button type="button" className={LINK} onClick={() => void onResolve(comment.resolved === '')}>
              {comment.resolved === '' ? 'Resolve' : 'Reopen'}
            </button>
            {mine ? (
              <>
                <button type="button" className={LINK} onClick={() => setDraft(comment.body)}>
                  Edit
                </button>
                <button type="button" className={LINK} onClick={() => void onDelete()}>
                  Delete
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function RowComments({ baseId, rowId, readOnly }: { baseId: string; rowId: string; readOnly: boolean }) {
  const me = useAuthStore((s) => s.user?.id ?? '');
  // Keyed by the row, so stepping to another record shows "Loading…" instead of the last thread.
  const [loaded, setLoaded] = useState<{ row: string; comments: RowComment[] } | null>(null);
  const [offline, setOffline] = useState(false);
  const comments = loaded?.row === rowId ? loaded.comments : null;
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

  const load = useCallback(() => {
    fetchComments(baseId, rowId).then(
      (list) => {
        setLoaded({ row: rowId, comments: list });
        setOffline(false);
      },
      () => setOffline(true),
    );
  }, [baseId, rowId]);

  useEffect(() => {
    load();
    return subscribeToComments(baseId, (message) => {
      if (message.row === rowId) load();
    });
  }, [baseId, rowId, load]);

  const changed = () => {
    load();
    void useCommentCountsStore.getState().refresh(baseId);
  };

  const send = async () => {
    if (draft.trim() === '' || sending) return;
    setSending(true);
    try {
      await addComment(baseId, rowId, draft);
      setDraft('');
      changed();
    } catch (error) {
      failed(error, 'Could not add the comment');
    } finally {
      setSending(false);
    }
  };

  const act = (what: string, run: () => Promise<unknown>) => async () => {
    try {
      await run();
      changed();
    } catch (error) {
      failed(error, what);
    }
  };

  if (offline && !comments) return <p role="alert" className="text-sm text-[var(--ink-2)]">Comments are not available offline.</p>;
  if (!comments) return <p className="text-sm text-[var(--ink-2)]">Loading…</p>;
  const open = comments.filter((c) => c.resolved === '');
  const resolved = comments.filter((c) => c.resolved !== '');
  const item = (c: RowComment) => (
    <CommentItem
      key={c.id}
      comment={c}
      mine={c.author === me}
      onEdit={(body) => act('Could not edit the comment', () => editComment(baseId, rowId, c.id, { body }))()}
      onResolve={(value) => act('Could not change the comment', () => editComment(baseId, rowId, c.id, { resolved: value }))()}
      onDelete={act('Could not delete the comment', () => deleteComment(baseId, rowId, c.id))}
    />
  );
  return (
    <div className="flex flex-col gap-3" data-testid="row-comments">
      {open.length === 0 && resolved.length === 0 ? <p className="text-sm text-[var(--ink-2)]">No comments yet.</p> : null}
      {open.length > 0 ? (
        <ol aria-label="Comments" className="flex flex-col gap-3">
          {open.map(item)}
        </ol>
      ) : null}
      {resolved.length > 0 ? (
        <div>
          <button type="button" className={LINK} aria-expanded={showResolved} onClick={() => setShowResolved((v) => !v)}>
            {resolved.length} resolved
          </button>
          {showResolved ? (
            <ol aria-label="Resolved comments" className="mt-2 flex flex-col gap-3 opacity-80">
              {resolved.map(item)}
            </ol>
          ) : null}
        </div>
      ) : null}
      {!readOnly ? (
        <div className="flex flex-col gap-1.5">
          <MentionTextarea
            label="Add a comment"
            tokens
            value={draft}
            onChange={setDraft}
            placeholder="Comment, or @ to mention someone or a page"
            rows={2}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button type="button" className={SEND} disabled={draft.trim() === '' || sending} onClick={() => void send()}>
            Comment
          </button>
        </div>
      ) : null}
    </div>
  );
}
