/**
 * @file PhoneStageHeader.tsx
 * @description The phone's docked bar (Frameer's PhoneHeader): Drift's mark at the left, or on a nested page a back chevron (no name: the title says where you are); then the title (the open folder, section or item; on an open item it is a button (a 44 px tall target) that opens WhereSheet: the folders it is in, Move and Rename), the sync dot (AppSyncDot) and who has the open item open; at the right the tools (Focus where it applies, Search, More). On a folder or section landing the large title (the folder's name, or the section's, at 32 px with its item count under it) sits under the bar; as the list scrolls it shrinks away and the bar's title takes over (Frameer's header writes it).
 * The large title is visual only (`decorative`): the folder view already has a screen-reader heading.
 * Used by: the app shell's phone stage.
 */
import { useState } from 'react';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import { ChromeIcon } from '@frameer/components/ui/ChromeIcons';
import { PhoneHeader } from '@frameer/shell/PhoneHeader';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { useStageStatsStore } from '@/stores/stageStatsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { AppSyncDot } from '@/sync/AppSyncDot';
import { ItemName } from '@/items/ui/ItemName';
import { shownName } from '@/items/registry';
import { DriftMark } from '../DriftMark';
import { useCrumbTrail } from './useCrumbTrail';
import { largeTitleFor } from './largeTitle';
import { OpenItemPeople } from './OpenItemPeople';
import { PhoneTools } from './PhoneTools';
import { folderIdOfPath, itemIdOfPath } from './views';
import { WhereSheet } from './WhereSheet';

export function PhoneStageHeader({ showFocus, onBrowse, browseLabel }: { showFocus: boolean; onBrowse?: () => void; browseLabel?: string }) {
  const { pathname } = useLocation();
  const router = useRouter();
  // The trail's snapshot also knows the folders the drive opened and, offline, the listing row a folder was opened from.
  const { trail, snapshot } = useCrumbTrail();
  const folderId = folderIdOfPath(pathname);
  const folder = folderId ? snapshot.byId[folderId] : undefined;
  // Synced children plus the ones that load on demand (files); the root has no item row, so its count is the workspace's.
  const rootCount = useWorkspaceStore((s) => s.currentWorkspace?.rootCount);
  // The open listing's "All" count wins: an upload moves it at once, while the folder's own counters follow with the sync.
  const listedTotal = useStageStatsStore((s) => s.total);
  const counted = folder ? (snapshot.childIds[folder.id]?.length ?? 0) + folder.lazyCount : folderId === null ? rootCount : undefined;
  const count = listedTotal ?? counted;
  const text = largeTitleFor(pathname, folder?.name, count);
  const nested = trail.length > 1;
  const last = trail[trail.length - 1];
  const title = text?.title ?? last?.label ?? 'Drift';
  // An open item (not a folder landing, which has its large title) gets a title that opens where it is.
  const itemId = itemIdOfPath(pathname);
  const synced = useItemsStore(selectSnapshot);
  const item = itemId && text === null ? synced.byId[itemId] : undefined;
  const [whereOpen, setWhereOpen] = useState(false);
  return (
    <>
      <PhoneHeader
        title={title}
        center={
          item ? (
            <button type="button" className="fr-phead-title flex min-h-11 min-w-0 items-center gap-1" aria-haspopup="menu" aria-expanded={whereOpen} aria-label={`${last?.nameType ? shownName(title, last.nameType) : title}: where it is, move, rename`} data-testid="phone-title" onClick={() => setWhereOpen(true)}>
              {/* The extension dimmed, as everywhere a name shows. */}
              <span className="min-w-0 truncate">{last?.nameType ? <ItemName name={title} type={last.nameType} /> : title}</span>
              <ChromeIcon name="chevronDown" aria-hidden="true" className="h-3.5 w-3.5 flex-none text-[var(--ink-3)]" />
            </button>
          ) : undefined
        }
        subtitle={text?.subtitle || undefined}
        largeTitle={text !== null}
        decorative
        leading={
          <Link to="/" aria-label="Drift home" className="flex h-11 w-11 items-center justify-center">
            <DriftMark size={30} variant="inverted" />
          </Link>
        }
        back={nested ? { label: 'Back', onClick: () => router.history.back() } : undefined}
        status={
          <>
            <AppSyncDot />
            <OpenItemPeople />
          </>
        }
        tools={<PhoneTools onBrowse={onBrowse} browseLabel={browseLabel} showFocus={showFocus} />}
        scrollKey={pathname}
      />
      {item && whereOpen ? <WhereSheet item={item} trail={trail} onClose={() => setWhereOpen(false)} /> : null}
    </>
  );
}
