/**
 * @file PageBody.tsx
 * @description The body of a page: the optional cover strip, the one title, the quiet properties strip and the editor in one centered 820 px column, with the outline rail in the margin to its right where there is room.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageDetailView.tsx and PageHero.tsx
 *
 * Used by: PageView (alone for a plain page, or as the index body of a page folder).
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { MoreHorizontal, Share2 } from '@/items/icons/lucide';
import { LineIcon } from '@frameer/icons/LineIcon';
import { toastError } from '@frameer/components';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { EditorLines } from '@/items/ui/EditorLines';
import { lazyView } from '@/items/lazyView';
import { parseCover, type Cover } from '@/items/cover';
import { useItemsStore } from '@/stores/itemsStore';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { useStageStatsStore } from '@/stores/stageStatsStore';
import { RestoreBanner } from '@/items/versions/RestoreBanner';
import { PageSnapshotOverlay } from './versions/PageSnapshotOverlay';
import { useHistoryCaption } from './versions/useHistoryCaption';
import { CoverBand } from './cover/CoverBand';
import { CoverPickerModal } from './cover/CoverPickerModal';
import { usePageFolderState } from './usePageFolderState';
import { useViewSettings } from '@/items/children/useViewSettings';
import { HiddenSubpagesGlyph } from '@/items/ui/HiddenSubpagesGlyph';
import { discardIfUntouched } from './discardUntouched';
import { PageTitle } from './PageTitle';
import { PropertiesStrip } from './PropertiesStrip';
import { JournalNav } from './JournalNav';
import { PageFind } from './PageFind';
import { Backlinks, OutlineRail, OutlineTicks } from './OutlineRail';
import { useBacklinks } from '@/items/links/useBacklinks';
import { useWidthBand } from './useWidthBand';

/**
 * The page editor: its own chunk, loaded as soon as this view's chunk is (the page view is warmed while the browser is idle), so a
 * page opens without waiting for it.
 */
const PageEditor = lazyView<{ itemId: string }>(() => import('@/page-editor/PageEditor').then((m) => ({ default: m.PageEditor })));
void PageEditor.preload();

/** The page column (820 px: title, properties, body and the subpages below share it), the rail beside it and the gap between them. The rail needs this much margin on both sides so the column stays centered. */
const COLUMN = 820;
const RAIL = 200;
const RAIL_GAP = 20;
const RAIL_FITS_AT = COLUMN + 2 * (RAIL + RAIL_GAP) + 32;
/** Where the stage is too narrow for the full rail but still has a margin for the slim one (a laptop with the sidebar open). */
const TICKS_FIT_AT = COLUMN + 2 * 56;
const outlineBand = (width: number): 'rail' | 'ticks' | 'none' => (width >= RAIL_FITS_AT ? 'rail' : width >= TICKS_FIT_AT ? 'ticks' : 'none');

/**
 * The wrapper holds the body back until the record is here. The stage is measured from the body's root element, and a measuring hook that ran on a first render with no root (the record still on its way after a deep link or a reload) never looked again: it kept its fallback width, a desktop one, and drew the full rail over a narrow stage (cut by the side panel).
 */
/** The links below the page stay out of sight while the page shows its loading lines: they would sit right under the lines and be pushed down, a layout shift, when the document arrives. */
const BACKLINKS_BELOW = 'mt-6 border-t border-[var(--line)] pt-4 [div:has([aria-label="Loading_the_page"])+&]:invisible';

export function PageBody({ itemId }: { itemId: string }) {
  const present = useItemsStore((s) => s.byId[itemId] !== undefined);
  return present ? <PageBodyContent itemId={itemId} /> : null;
}

function PageBodyContent({ itemId }: { itemId: string }) {
  const item = useItemsStore((s) => s.byId[itemId]);
  const folder = usePageFolderState(item);
  const [coverOpen, setCoverOpen] = useState(false);
  const cover: Cover | null = parseCover(item?.cover);
  const hasCover = cover !== null;
  // Measured, not a container query: a container-type on an ancestor would make it the containing block of the editor's fixed menus (the slash menu opened away from the caret).
  const root = useRef<HTMLDivElement>(null);
  const outline = useWidthBand(root, outlineBand, 'rail');
  const railFits = outline === 'rail';
  const ticksFit = outline === 'ticks';
  // A version being previewed replaces the editor; leaving the page ends the preview.
  const previewed = usePageVersionStore((s) => (s.preview?.itemId === itemId ? s.preview.version : null));
  const savedToHistory = useHistoryCaption(itemId);
  const backlinks = useBacklinks(itemId, item?.updated);
  useEffect(
    () => () => {
      const store = usePageVersionStore.getState();
      if (store.preview?.itemId === itemId) store.closePreview();
      // A table selection's summary in the status line does not outlive the page.
      if (useStageStatsStore.getState().text !== null) useStageStatsStore.getState().clear();
      // A page made by "New page" that was only opened goes away with the view (no trash entry).
      discardIfUntouched(itemId);
    },
    [itemId],
  );
  // The docked bar of a page (PageA): Saved and who is here come from the shell, then Add (the add menu), the coral Share and the "..." item menu (Favorite, Add subpage, Move, Delete). A page folder's actions act on the whole file.
  const target = folder.folder ?? item;
  // A page folder's subpages can be kept out of the Pages tree; the setting is the folder's own.
  const { view: folderView, update: updateFolderView } = useViewSettings(folder.folder?.id ?? '');
  const hideInTree = folderView.hideSubpagesInTree;
  const canHide = Boolean(folder.folder) && folder.subpageCount > 0;
  const tools = useMemo<StageTool[]>(
    () =>
      target && item
        ? [
            // The add menu (where, then what) starts inside this page; quiet, since Share is the bar's one coral button.
            { id: 'add', label: 'Add inside or next to this page', line: 'addpage', desktopOnly: true, onClick: (anchor) => useCreateSheetStore.getState().show({ anchor }) },
            { id: 'share', label: 'Share', icon: Share2, primary: true, onClick: () => useShareDialogStore.getState().open(target) },
            // Add cover leaves the title's hover row for the menu; Icon and color is the menu's own entry.
            { id: 'more', label: 'More', icon: MoreHorizontal, onClick: (anchor) => useItemMenuStore.getState().open('menu', [target], anchor, { extra: [{ id: 'cover', label: hasCover ? 'Change cover' : 'Add cover', icon: <LineIcon name="cover" size={16} inherit />, onSelect: () => setCoverOpen(true) }, ...(canHide ? [{ id: 'hide-subpages', label: hideInTree ? 'Show subpages in sidebar' : 'Hide subpages in sidebar', icon: <HiddenSubpagesGlyph size={16} />, onSelect: () => updateFolderView({ hideSubpagesInTree: !hideInTree }) }] : [])], openPage: true }) },
          ]
        : [],
    [target, item, hasCover, canHide, hideInTree, updateFolderView],
  );
  useStageTools(tools);

  if (!item) return null;

  const convertBack = () => {
    if (folder.folder) useItemsStore.getState().demoteItem(folder.folder.id).catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not turn the folder back into a page'));
  };

  return (
    <div ref={root} className="flex flex-col" data-testid="page-body">
      <PageFind bodyRef={root} />
      {cover ? (
        <CoverBand
          cover={cover}
          onChange={() => setCoverOpen(true)}
          onReposition={(offsetY) => { if (cover.kind === 'image') void useItemsStore.getState().updateItem(item.id, { cover: { ...cover, offsetY } }); }}
        />
      ) : null}
      <div className="px-4 md:px-10">
        {/* The one centered column: title, properties and body share its edges. The rail hangs in the margin to its right. */}
        <div className="relative mx-auto w-full flex-none text-base" style={{ maxWidth: COLUMN }}>
          <JournalNav item={item} />
          <PageTitle item={item} subpages={folder.subpageCount > 0} hasCover={cover !== null} />
          <div className="mt-3">
            <PropertiesStrip item={item} location={folder.location ?? null} subpageCount={folder.subpageCount} onConvertBack={folder.canConvertBack ? convertBack : null} savedToHistory={savedToHistory} />
          </div>
          {/* With subpages the listing follows directly, so the click-below space shrinks (see the editor's trailing space). */}
          <div className={`pt-2 ${folder.subpageCount > 0 ? 'pb-0 [--editor-tail:12px] [--editor-min:48px]' : 'pb-32'}`}>
            <RestoreBanner item={item} />
            {previewed ? (
              <PageSnapshotOverlay itemId={itemId} version={previewed} />
            ) : (
              <Suspense fallback={<EditorLines />}>
                <PageEditor itemId={itemId} />
              </Suspense>
            )}
          </div>
          {railFits ? null : <Backlinks links={backlinks} className={BACKLINKS_BELOW} />}
          {railFits ? <OutlineRail itemId={itemId} links={backlinks} /> : null}
          {ticksFit ? <OutlineTicks itemId={itemId} /> : null}
        </div>
      </div>
      {coverOpen ? <CoverPickerModal current={cover} onClose={() => setCoverOpen(false)} onPick={(next) => void useItemsStore.getState().updateItem(item.id, { cover: next })} /> : null}
    </div>
  );
}
