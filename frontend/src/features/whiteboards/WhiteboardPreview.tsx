/**
 * @file WhiteboardPreview.tsx
 * @description The Preview slot of the `whiteboard` type (the side panel's Preview tab): the board's thumbnail, or a note while it has none yet. Does not import Excalidraw.
 *
 * Used by: the type registry (the whiteboard's `Preview` slot).
 */
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { useItemsStore } from '@/stores/itemsStore';

export function WhiteboardPreview({ itemId }: { itemId: string }) {
  const board = useItemsStore((s) => s.byId[itemId]);
  const url = useThumbUrl(board ?? { type: 'whiteboard', thumbs: null });
  if (!board) return null;
  return url ? (
    <img src={url} alt={`Preview of ${board.name}`} data-testid="whiteboard-preview" className="w-full rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper)]" />
  ) : (
    <p className="rounded-[var(--radius-thumb)] border border-dashed border-[var(--line-2)] px-3 py-6 text-center text-[13px] text-[var(--ink-2)]">The preview appears after the board has been edited.</p>
  );
}
