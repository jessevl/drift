/**
 * @file ItemListView.tsx
 * @description The Recent and Starred views of the drive: a plain list of items from the server (`/api/me/recent`, `/api/me/starred`), each with its glyph, name, the folder it lives in and when it was opened or changed. Opening a row opens the item; the context menu and the `…` button are the drive's.
 *
 * The lists are queries rather than folders, so most of their items are not in the sync set; the shared item menu works on those too.
 * Used by: the `/drive/recent` and `/drive/starred` routes.
 */
import { useEffect, useState } from 'react';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { fetchMeList, type ListedItem, type MeList } from '@/api/homeApi';
import { AppLink } from '@frameer/shell/AppLink';
import { hrefOf } from '@/items/hrefs';
import { PathLine } from '@/features/search/PathLine';
import { asListed } from '@/items/pageFolders';
import { RowMenuButton, StarMark } from '@/items/children/parts';
import { RowThumb } from '@/items/children/rowParts';
import { ItemName } from '@/items/ui/ItemName';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { formatBytes, relativeTime } from '@/lib/format';
import { isContainerType, isNativeType } from '@/items/registry';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { editedByLine, editorOf } from '@/items/ui/editedByLine';
import type { Item } from '@/items/types';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useItemsStore } from '@/stores/itemsStore';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';
import { countText } from '@/app/shell/statusText';
import { useStageText } from '@/stores/stageStatsStore';

const LIST = 'overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]';
/** How many starred photos show before "Show all". */
const MEDIA_PEEK = 5;

const COPY: Record<'recent' | 'starred', { title: string; subtitle: string; empty: string; art: 'recent' | 'starred' }> = {
  recent: { title: 'Recent', subtitle: 'What you opened lately, newest first.', empty: 'Nothing here yet. Items you open show up here.', art: 'recent' },
  starred: { title: 'Starred', subtitle: 'Items you marked with a star.', empty: 'No starred items. Star an item from its menu to find it here.', art: 'starred' },
};

/**
 * The Modified column: when (Recent: when it was opened) and, in Starred, who changed it. One line wide enough for
 * "Ines de Vries · 8 minutes ago" at 1280 px and up; a longer name ends in "…", with the whole line as the tooltip.
 */
function ModifiedCell({ text, item }: { text: string | null; item: Item }) {
  const name = usePeopleStore(selectPersonName(editorOf(item)));
  const line = text ?? editedByLine(name, item.updated);
  return (
    <span data-testid="row-modified" title={line} className="hidden w-[196px] flex-none truncate whitespace-nowrap text-right text-[12.5px] text-[var(--ink-2)] sm:block">
      {line}
    </span>
  );
}

export function ItemListView({ list }: { list: Extract<MeList, 'recent' | 'starred'> }) {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  // What was loaded and for which list: anything else is stale and shows as loading.
  const [loaded, setLoaded] = useState<{ key: string; rows: ListedItem[] | null } | null>(null);
  const states = useItemStateStore((s) => s.byItem);
  const live = useItemsStore((s) => s.byId);
  const openMenu = useItemMenuStore((s) => s.open);
  const copy = COPY[list];
  const phone = useIsMobile();

  const key = `${workspace ?? ''}:${list}`;
  useEffect(() => {
    if (!workspace) return;
    let current = true;
    fetchMeList(list, workspace)
      .then((rows) => current && setLoaded({ key, rows }))
      .catch(() => current && setLoaded({ key, rows: null }));
    return () => {
      current = false;
    };
  }, [workspace, list, key]);
  const rows = loaded?.key === key ? loaded.rows : undefined;
  const failed = loaded?.key === key && loaded.rows === null;

  // Unstarring takes a row out at once; the next visit reloads.
  // Recent is for documents: folders the person walked through crowd it, so they wait behind a "Folders" chip.
  const [withFolders, setWithFolders] = useState(false);
  const isFolder = (row: ListedItem) => isContainerType(row.item.type) && row.item.index === '';
  const shown = rows?.filter((row) => (list !== 'starred' || states[row.item.id]?.starred !== false) && (list !== 'recent' || withFolders || !isFolder(row)));
  useStageText(shown ? countText(shown.length, 'item', 'items') : null);

  // Starred holds photo favourites too (the heart is the star): documents and folders come first, the photos wait below as a short list.
  const [allMedia, setAllMedia] = useState(false);
  const media = list === 'starred' ? (shown ?? []).filter((row) => /^(image|video)\//.test(row.item.mime)) : [];
  const docs = media.length > 0 ? (shown ?? []).filter((row) => !media.includes(row)) : (shown ?? []);

  const renderRow = ({ item: fetched, location, lastOpened }: ListedItem) => {
    const item = asListed(live[fetched.id] ?? fetched);
    return (
      <li
        key={item.id}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu('menu', [item], { x: event.clientX, y: event.clientY }, { names: 'drive' });
        }}
        className={`group flex items-center gap-3 border-b border-[var(--line)] px-3 last:border-b-0 hover:bg-[var(--hover)] ${phone ? 'min-h-[60px] py-1' : 'h-[46px]'}`}
      >
        <RowThumb item={item} />
        <AppLink href={hrefOf(item)} className="flex min-w-0 flex-1 flex-col justify-center text-sm font-medium text-[var(--ink)] outline-none focus-visible:underline max-md:min-h-11">
          <span className="flex min-w-0 items-center gap-2">
            <ItemName name={item.name} type={item.type} context="drive" />
            <StarMark starred={states[item.id]?.starred === true} />
          </span>
          {phone ? (
            // The line a Drive row has (when, how big), and the folder this list adds on a line of its own: squeezed beside them the path cut to "Cl… / H.. / Inv…".
            <span data-testid="item-time" className="flex min-w-0 flex-col text-[12.5px] font-normal text-[var(--ink-2)]">
              <span className="truncate">{[relativeTime(list === 'recent' ? lastOpened : item.updated), item.size > 0 && !isNativeType(item.type) ? formatBytes(item.size) : ''].filter(Boolean).join(' · ')}</span>
              <PathLine path={location === '' ? 'Drive' : location} className="min-w-0" />
            </span>
          ) : null}
        </AppLink>
        <span className="hidden min-w-0 max-w-[38%] flex-none text-[12.5px] text-[var(--ink-2)] md:flex" data-testid="row-location">
          <PathLine path={location === '' ? 'Drive' : location} className="w-full" />
        </span>
        <ModifiedCell text={list === 'recent' ? relativeTime(lastOpened) : null} item={item} />
        <RowMenuButton item={item} onOpen={(anchor) => openMenu('menu', [item], anchor, { names: 'drive' })} className={phone ? '!h-11 !w-11' : 'opacity-0 group-hover:opacity-100'} />
      </li>
    );
  };
  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`h-full overflow-y-auto ${STAGE_SCROLL}`}>
      <div className="px-[18px] pb-3 pt-3.5">
        <h1 id="stage-title" className="sr-only text-[22px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--ink)] md:text-[28px]">
          {copy.title}
        </h1>
        <p className="text-[12.5px] text-[var(--ink-2)]">{copy.subtitle}</p>
        {list === 'recent' && rows?.some(isFolder) ? (
          <button
            type="button"
            aria-pressed={withFolders}
            onClick={() => setWithFolders(!withFolders)}
            className={`mt-2 h-11 rounded-full border px-3.5 text-[13px] md:h-8 md:px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${withFolders ? 'border-[var(--coral-line)] bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'border-[var(--line-2)] text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}
          >
            {withFolders ? 'Folders' : 'Add folders'} · {rows.filter(isFolder).length}
          </button>
        ) : null}
      </div>
      <div className="px-[18px] pb-28">
        {failed ? (
          <p role="alert" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Could not load this list. Check your connection.
          </p>
        ) : shown === undefined ? (
          <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Loading…
          </p>
        ) : shown.length === 0 ? (
          <EmptyState kind={copy.art} testId="list-empty">
            {copy.empty}
          </EmptyState>
        ) : (
          <>
            {docs.length > 0 ? (
              <ul aria-label={copy.title} className={LIST}>
                {docs.map(renderRow)}
              </ul>
            ) : null}
            {media.length > 0 ? (
              <section aria-label="Photos and videos" className="mt-6 flex flex-col gap-2">
                <h2 className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                  Photos and videos · {media.length}
                </h2>
                <ul aria-label="Starred photos and videos" className={LIST}>
                  {(allMedia ? media : media.slice(0, MEDIA_PEEK)).map(renderRow)}
                </ul>
                {media.length > MEDIA_PEEK ? (
                  <button type="button" onClick={() => setAllMedia(!allMedia)} className="h-9 self-start rounded-full px-3 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                    {allMedia ? 'Show fewer' : `Show all ${media.length}`}
                  </button>
                ) : null}
              </section>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
