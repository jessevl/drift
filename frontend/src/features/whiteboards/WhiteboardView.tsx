/**
 * @file WhiteboardView.tsx
 * @description The view of a `.dboard` file at `/i/$id`: the whole stage is the canvas. While a version is previewed from the Versions tab the stage shows that snapshot instead, under the shared overlay bar (Restore, Back to current) and the scrubber. The name is the page's heading for assistive technology (the visible one is the last crumb of the header pill, which draws it with its dimmed extension).
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawFullscreen.tsx
 *
 * Used by: the type registry (the whiteboard's `View` slot, lazily loaded, so Excalidraw stays out of the main bundle).
 */
import { lazy, Suspense, useMemo } from 'react';
import { MoreHorizontal, Share2 } from '@/items/icons/lucide';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { ItemName } from '@/items/ui/ItemName';
import { RestoreBanner } from '@/items/versions/RestoreBanner';
import { SnapshotOverlay } from '@/items/versions/SnapshotOverlay';
import { useBoardMenuStore } from '@/stores/boardMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { WhiteboardCanvas } from './WhiteboardCanvas';
import { useClosedSidePanel } from './useClosedSidePanel';

const BoardSnapshot = lazy(() => import('./BoardSnapshot'));

export function WhiteboardView({ itemId }: { itemId: string }) {
  const board = useItemsStore((s) => s.byId[itemId]);
  // The docked bar of a board: who is here comes from the shell, then the coral Share and "Export and more" (its menu is the canvas's BoardMenu).
  const tools = useMemo<StageTool[]>(
    () =>
      board
        ? [
            { id: 'share', label: 'Share', icon: Share2, primary: true, onClick: () => useShareDialogStore.getState().open(board) },
            { id: 'more', label: 'Export and more', icon: MoreHorizontal, onClick: (anchor) => useBoardMenuStore.getState().ask(anchor) },
          ]
        : [],
    [board],
  );
  useStageTools(tools);
  useClosedSidePanel(itemId);
  const previewed = usePageVersionStore((s) => (s.preview?.itemId === itemId ? s.preview.version : null));
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden" data-testid="whiteboard-view">
      <h1 className="sr-only">{board ? <ItemName name={board.name} type={board.type} /> : 'Whiteboard'}</h1>
      {board ? (
        <div className="absolute inset-x-3 top-14 z-20 empty:hidden">
          <RestoreBanner item={board} />
        </div>
      ) : null}
      {previewed ? (
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-3 pt-16">
          <SnapshotOverlay itemId={itemId} version={previewed}>
            <Suspense fallback={null}>
              <BoardSnapshot itemId={itemId} version={previewed} />
            </Suspense>
          </SnapshotOverlay>
        </div>
      ) : (
        <WhiteboardCanvas itemId={itemId} />
      )}
    </div>
  );
}
