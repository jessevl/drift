/**
 * @file CommentBadge.tsx
 * @description The small badge with the number of open comments of a record, on grid rows and cards; nothing when it has none.
 * Used by: the grid rows, the card body (kanban, gallery).
 */
import { MessageSquare } from '@/items/icons/lucide';
import { selectCommentCount, useCommentCountsStore } from '@/stores/commentCountsStore';

export function CommentBadge({ rowId }: { rowId: string }) {
  const count = useCommentCountsStore(selectCommentCount(rowId));
  if (count === 0) return null;
  return (
    <span data-testid="comment-badge" title={count === 1 ? '1 open comment' : `${count} open comments`} className="inline-flex h-[18px] flex-shrink-0 items-center gap-0.5 rounded-full bg-[var(--paper-3)] px-1.5 text-[11px] font-medium text-[var(--ink-2)]">
      <MessageSquare className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
      <span className="sr-only">Open comments:</span>
      {count}
    </span>
  );
}
