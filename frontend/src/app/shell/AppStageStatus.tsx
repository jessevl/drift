/**
 * @file AppStageStatus.tsx
 * @description The quiet status line floating over the foot of the stage on the one material (content scrolls under it and rests clear of it; surface.css), on Frameer's StageStatus: how many items are here and how much space they use (the open listing's count and the folder's size, else the workspace's; Photos, Trash, Search, Activity and every other system view show their own count, and hold back until they have one). The not-saved hint sits in the same live region. The sync state is the dot after the title, so it is not repeated here.
 * Based on docs/design/README.md ("Hints")
 *
 * Used by: the app shell.
 */
import { useLocation } from '@tanstack/react-router';
import { StageStatus } from '@frameer/shell/StageStatus';
import { isNativeType } from '@/items/registry';
import { useItemById } from '@/items/useItemById';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { childrenOf } from '@/stores/selectors/tree';
import { useStageStatsStore } from '@/stores/stageStatsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { NotSavedHint } from '@/sync/NotSavedHint';
import { hintSummary } from './hintSummary';
import { reportsOwnStatus } from './statusText';
import { folderIdOfPath, isSettingsPath, itemIdOfPath } from './views';

export function AppStageStatus() {
  const { pathname } = useLocation();
  const snapshot = useItemsStore(selectSnapshot);
  const storageUsed = useWorkspaceStore((s) => s.currentWorkspace?.storageUsed ?? 0);
  const folderId = folderIdOfPath(pathname);
  // A listing reports its own count and the folder's size; elsewhere the hint counts what this device holds.
  const stats = useStageStatsStore();
  const listed = stats.count !== null;
  const count = listed ? stats.count : folderId !== null || pathname.startsWith('/drive') ? childrenOf(snapshot, folderId ?? '').length : Object.keys(snapshot.byId).length;
  const size = listed && stats.size !== null ? stats.size : storageUsed;
  // An open item (a page) is not a listing: show its own size, and no workspace totals.
  const itemId = itemIdOfPath(pathname);
  // A file is listed, not synced: the hook finds it in the listings or fetches it.
  const openItem = useItemById(itemId);
  const itemSize = itemId ? (openItem?.size ?? 0) : null;
  // Photos and its pages count their own photos, albums and memories; until they say so the line holds back rather than show the drive's totals.
  // System views count their own things; until a view says so the line holds back rather than show the previous view's or the drive's totals. The landings of Pages, Whiteboards and Bases say their count in the docked bar, so the line holds back there too.
  const own = stats.text ?? (reportsOwnStatus(pathname) && stats.count === null ? '' : null);
  // A page (like every native item) keeps its content in the database: its file size reads "0 B" and means nothing, so none is shown.
  const summary = own ?? (openItem && isNativeType(openItem.type) ? '' : hintSummary({ itemSize, count: count ?? 0, hasMore: listed && stats.hasMore, size }));
  // Home is a hub and Settings a form, not listings: they have no status line.
  if (pathname === '/' || isSettingsPath(pathname)) return null;
  return (
    <StageStatus parts={summary ? [<span key="summary" data-testid="stage-summary">{summary}</span>] : []}>
      <NotSavedHint />
    </StageStatus>
  );
}
