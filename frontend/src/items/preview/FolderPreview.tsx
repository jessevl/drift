/**
 * @file FolderPreview.tsx
 * @description Quick Look's preview of a folder: its glyph and name, how many items and how big, when it changed and who changed it, the newest few of its photos, and Open. Quick Look steps through folders as through files; a card with only the name told nothing.
 * The photos are the first page of the folder's listing of pictures (newest first), kept for the session so stepping back does not ask again.
 * Used by: QuickLook.
 */
import { useEffect, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { fetchListing } from '@/api/listingApi';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { editedByLine, editorOf } from '@/items/ui/editedByLine';
import { countLabel, formatBytes } from '@/lib/format';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { OUTLINED_LINK } from './viewers/helpers';

/** How many photos the preview shows. */
const PHOTOS = 6;

/** The photos found per folder this session; an empty list when it has none or the server could not be asked. */
const photosOf = new Map<string, readonly Item[]>();

function useFolderPhotos(folder: Item): readonly Item[] {
  const [photos, setPhotos] = useState<{ id: string; items: readonly Item[] }>(() => ({ id: folder.id, items: photosOf.get(folder.id) ?? [] }));
  useEffect(() => {
    if (photosOf.has(folder.id)) return;
    let current = true;
    fetchListing({ folder: folder.id, workspace: folder.workspace, sort: 'updated', dir: 'desc', limit: PHOTOS, shape: 'tiles', filters: { kinds: ['image'] } })
      .then((response) => {
        const items = response.notModified ? [] : response.items.slice(0, PHOTOS);
        photosOf.set(folder.id, items);
        if (current) setPhotos({ id: folder.id, items });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [folder.id, folder.workspace]);
  return photos.id === folder.id ? photos.items : (photosOf.get(folder.id) ?? []);
}

function Photo({ item }: { item: Item }) {
  const url = useThumbUrl(item, 's');
  return (
    <li className="aspect-square overflow-hidden rounded-[10px] bg-[var(--paper-2)]">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" draggable={false} /> : null}
    </li>
  );
}

export function FolderPreview({ item }: { item: Item }) {
  const router = useRouter();
  const photos = useFolderPhotos(item);
  const editorName = usePeopleStore(selectPersonName(editorOf(item)));
  const count = item.nativeCount + item.lazyCount;
  const facts = [kindLabel(glyphKindOf(item)), countLabel(count), item.size > 0 ? formatBytes(item.size) : null].filter(Boolean).join(' · ');
  const modified = editedByLine(editorOf(item) === '' ? '' : editorName, item.updated);
  return (
    <div data-testid="folder-preview" className="mx-auto flex w-full max-w-[460px] flex-col items-center gap-3 rounded-[18px] border border-[var(--line)] bg-[var(--paper)] px-8 py-9 text-center">
      <ItemGlyph item={item} size="lg" />
      <div className="min-w-0 max-w-full">
        <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
          <ItemName name={item.name} type={item.type} />
        </p>
        <p className="text-[13px] text-[var(--ink-2)]">{facts}</p>
        {modified ? <p className="text-[13px] text-[var(--ink-2)]">Modified {modified}</p> : null}
      </div>
      {photos.length > 0 ? (
        <ul aria-label={`Photos in ${item.name}`} className="grid w-full grid-cols-3 gap-1.5">
          {photos.map((photo) => (
            <Photo key={photo.id} item={photo} />
          ))}
        </ul>
      ) : null}
      <button type="button" onClick={() => router.history.push(hrefOf(item))} className={OUTLINED_LINK}>
        Open
      </button>
    </div>
  );
}
