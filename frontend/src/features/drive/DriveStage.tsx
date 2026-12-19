/**
 * @file DriveStage.tsx
 * @description The Drive stage: `/drive` lists the workspace root and `/drive/f/$folderId` a folder, with the shared ChildrenView in the mode the folder remembers. `/drive` is the bare root listing (Home is its own screen). A folder this device does not sync is fetched with its ancestors so the breadcrumb can name it; offline it cannot be, so the stage says the folder is not on this device and opens it once the device is back online.
 * Based on planneer@a73f6b2:frontend/src/routes/pages.tsx (the collection route)
 *
 * Used by: the `/` and `/drive` routes.
 */
import { useEffect, useState } from 'react';
import { Navigate } from '@tanstack/react-router';
import { fetchItem, fetchItemsByIds } from '@/api/itemsApi';
import { LinkedStrip } from '@/items/linked/LinkedStrip';
import { ChildrenView } from '@/items/children/ChildrenView';
import { useViewSettings } from '@/items/children/useViewSettings';
import { isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useSyncStore } from '@/stores/syncStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';

type Lookup = { state: 'loading' } | { state: 'missing' } | { state: 'offline' } | { state: 'ready' };

/** Loads a folder that is not in the sync set, and its ancestors, into the visited-folders store. Offline there is nothing to ask, so it waits for the connection (and asks again then) instead of calling the folder missing. */
function useUnsyncedFolder(folderId: string, synced: Item | undefined): Lookup {
  const visited = useVisitedFoldersStore((s) => s.byId[folderId]);
  const online = useSyncStore((s) => s.isOnline);
  const [lookup, setLookup] = useState<Lookup>({ state: 'loading' });

  useEffect(() => {
    if (synced || visited || !online) return;
    let current = true;
    void (async () => {
      try {
        const item = await fetchItem(folderId);
        if (!current) return;
        if (!item || item.deleted || !isContainerType(item.type)) {
          setLookup({ state: 'missing' });
          return;
        }
        const known = useItemsStore.getState().byId;
        const ancestors = item.path.split('/').filter((id) => id !== '' && !known[id]);
        const parents = ancestors.length > 0 ? await fetchItemsByIds(ancestors) : [];
        if (current) useVisitedFoldersStore.getState().add([item, ...parents]);
      } catch {
        // A request that failed because the connection dropped is not an answer: the offline state shows, and the lookup runs again on reconnect.
        if (current && useSyncStore.getState().isOnline) setLookup({ state: 'missing' });
      }
    })();
    return () => {
      current = false;
    };
  }, [folderId, synced, visited, online]);

  if (synced || visited) return { state: 'ready' };
  return online ? lookup : { state: 'offline' };
}

const LOOKUP_TEXT: Record<Exclude<Lookup['state'], 'ready'>, { title: string; body?: string }> = {
  loading: { title: 'Opening folder…' },
  missing: { title: 'Folder not available', body: 'It may have been deleted, or you may not have access to it.' },
  offline: { title: 'Not on this device', body: 'You are offline, and this folder is not kept on this device. It opens when you are back online.' },
};

function Listing({ folderId }: { folderId: string }) {
  const { view, update } = useViewSettings(folderId);
  const synced = useItemsStore((s) => (folderId ? s.byId[folderId] : undefined));
  const visited = useVisitedFoldersStore((s) => (folderId ? s.byId[folderId] : undefined));
  const folder = synced ?? visited ?? null;
  const lookup = useUnsyncedFolder(folderId, synced);

  if (folderId && lookup.state !== 'ready') {
    const text = LOOKUP_TEXT[lookup.state];
    return (
      <section className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center" aria-labelledby="stage-title" data-testid="folder-lookup" data-state={lookup.state}>
        <h1 id="stage-title" className="text-[21px] font-semibold text-[var(--ink)]">
          {text.title}
        </h1>
        {text.body ? <p className="text-sm text-[var(--ink-2)]">{text.body}</p> : null}
      </section>
    );
  }

  // A page folder is its index page: opening the folder opens the page, which lists the subpages itself.
  if (folder?.index) return <Navigate to="/i/$id" params={{ id: folder.index }} replace />;

  return (
    <div className="flex h-full flex-col">
      {/* Linked folders (the server's disk) sit above the workspace root only. */}
      {folderId === '' ? <LinkedStrip /> : null}
      <div className="min-h-0 flex-1">
        <ChildrenView containerId={folderId} viewSettings={view} onViewSettingsChange={update} source="merged" container={folder} />
      </div>
    </div>
  );
}

/** The drive's root (no id) or one folder. Keyed by folder, so the lookup state starts fresh for each. */
export function DriveStage({ folderId }: { folderId?: string }) {
  return <Listing key={folderId ?? 'root'} folderId={folderId ?? ''} />;
}
