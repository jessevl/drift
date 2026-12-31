/**
 * @file InfoPanel.tsx
 * @description The Info pane of every item type, one scroll with no tabs, and the same card Quick Look shows over the photo. One structure on two surfaces: the header (glyph, name that renames in place in the side panel, kind and size), in the side panel the type's own preview (the registry's `Preview`) and Open, Share and Download, "Looks like, by AI" for a document Compass read (with a rename chip for a machine-made name), the people row, then the sections in a fixed order under kickers: Photo (taken, place with a Map link, camera, lens, exposure, focal length), People in the photo (while People is on; in Quick Look its face boxes are drawn on Quick Look's photo instead of a small copy), Albums, Details (Location, Modified, Created, Size, Dimensions, Tags you can edit with suggestions, Linked from, In bases with "Show in base"), the compact Versions card and, in the side panel, the Activity timeline. Rows and sections with nothing to say are left out; there is no due date on files. "All versions" drills into a Versions page inside the panel with a back chevron (in Quick Look it opens the version scrubber), so the panel never grows longer than the screen; a smart folder's "Edit rules" drills into its Rules page the same way. Quick Look sets the dark token set on the card's container (as edit mode does), so the same parts read on its near-black ground.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageMetaPanel.tsx
 *
 * The item is the first selected one, else the one that is open. Editing
 * stays in the item's own view and its menu, and this tab reads. While a Word document is open its editor adds Outline and
 * Comments beside Info as tabs (OfficePanelTabs).
 * Used by: the side panel (registered in SidePanel.tsx), Quick Look (`floating`).
 */
import { VersionsShell } from './VersionsShell';
import { lazy, Suspense, useEffect, useState } from 'react';
import { LineIcon } from '@frameer/icons/LineIcon';
import { downloadItems } from '@/items/actions/operations';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { OfficePanelTabs } from '@/items/office/OfficePanelTabs';
import { asListed } from '@/items/pageFolders';
import { getTypeDef } from '@/items/registry';
import type { Item } from '@/items/types';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { ItemName } from '@/items/ui/ItemName';
import { useSmartUiStore } from '@/stores/smartUiStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { useVersionsRequestStore } from '@/stores/versionsRequestStore';
import { AppLink } from '@frameer/shell/AppLink';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { editorOf } from '@/items/ui/editedByLine';
import { ActivityPanel } from './ActivityPanel';
import { preloadVersionsPage, VersionsPageLazy } from './versionsPageChunk';
import { hasVersions } from './infoModel';
import { useItemMeta } from '@/items/quicklook/useItemFacts';
import { PanelSection, Property, When } from './infoParts';
import { KICKER, OUTLINED } from './infoStyles';
import { dimensionsLabel, sizeLabel, useParentFolder } from './infoFacts';
import { InAlbums, InBases, LinkedFrom } from './InfoRows';
import { InfoPhoto } from './InfoPhoto';
import { InfoPeople } from './InfoPeople';
import { InfoName } from './InfoName';
import { InfoDescription } from './InfoDescription';
import { InfoTags } from './InfoTags';
import { InfoVersions } from './InfoVersions';
import { useLocation } from '@tanstack/react-router';
import { useInfoNameContext } from './useInfoNameContext';
import { useSubjectItem } from './useSubjectItem';
import { countText } from '@/items/albums/albumFacts';
import { useAlbumFigures } from '@/items/albums/useAlbumFigures';

// The full list loads only when someone drills into it.
// People in a photo is a lazy chunk: the faces list, the tagging drawing and the naming dialog stay out of the entry.
const PeopleInPhoto = lazy(() => import('@/items/people/PeopleInPhoto').then((m) => ({ default: m.PeopleInPhoto })));
// A smart folder's "Edit rules" sheet loads the rule builder only when it is asked for.
const SmartRulesSheet = lazy(() => import('@/features/smart/SmartRulesSheet').then((m) => ({ default: m.SmartRulesSheet })));

export function InfoPanel() {
  const found = useSubjectItem();

  if (!found) {
    return (
      <EmptyState kind="folder" size="panel" testId="info-empty" title="Nothing selected" className="h-full min-h-[320px]">
        Select an item to see its details here.
      </EmptyState>
    );
  }
  // A document editor may add pages beside Info (Word's Outline and Comments).
  return (
    <OfficePanelTabs>
      <InfoCard key={found.id} item={asListed(found)} />
    </OfficePanelTabs>
  );
}

interface InfoCardProps {
  item: Item;
  /** Quick Look's info: the same sections on the dark surface Quick Look gives it, without the preview and the action row (the photo and Quick Look's bar are right there) and without the activity timeline. */
  floating?: boolean;
  /** Called when a link inside the card leaves for another page (Quick Look closes itself). */
  onNavigate?: (() => void) | undefined;
  /** Quick Look's "All versions": opens its version scrubber instead of the panel's Versions page. */
  onShowVersions?: (() => void) | undefined;
}

/**
 * One structure for the side panel and Quick Look: the header (glyph, name, kind and size), then in the side panel the
 * preview and the actions, then the sections in a fixed order: Photo (taken, place, camera), People (faces in a photo),
 * Albums, Details (location, modified, created, size, dimensions, tags, linked from), Versions and, in the side panel,
 * Activity. A row or section with nothing to say is left out.
 */
export function InfoCard({ item, floating = false, onNavigate, onShowVersions }: InfoCardProps) {
  const TypePreview = getTypeDef(item.type).Preview;
  const nameContext = useInfoNameContext();
  const phone = useIsMobile();
  // The item that is open in the main area needs no Open button.
  const alreadyOpen = useLocation().pathname === hrefOf(item);
  const location = useParentFolder(item);
  // An album speaks photo language: "Album · 11 photos", no extension, no byte size, no folder (it lives in Photos).
  const album = item.type === 'album';
  const figures = useAlbumFigures(album ? item.workspace : undefined, item.id, item.updated);
  const size = album ? (figures ? countText(figures.count, figures.capped) : null) : sizeLabel(item);
  const kind = kindLabel(glyphKindOf(item));
  const meta = useItemMeta(item);
  const dimensions = dimensionsLabel(meta);
  // One scroll for every item: the timeline and a compact versions card are sections of this panel; the full list is a page of it.
  const [versionsOpen, setVersionsOpen] = useState(false);
  // The context menu's "Versions" row asks for this page.
  const requested = useVersionsRequestStore((s) => s.itemId === item.id);
  const showVersions = (versionsOpen || requested) && !floating;
  // The list's chunk loads as soon as the panel shows an item that has one, so "All versions" opens in the same frame.
  const versioned = Boolean(getTypeDef(item.type).versioned);
  useEffect(() => {
    if (versioned && !floating) preloadVersionsPage();
  }, [versioned, floating]);
  const closeVersions = () => {
    setVersionsOpen(false);
    useVersionsRequestStore.getState().take(item.id);
  };

  const rulesOpen = useSmartUiStore((s) => s.sheet[item.id] === true) && !floating;

  if (rulesOpen) {
    return (
      <Suspense fallback={null}>
        <SmartRulesSheet item={item} />
      </Suspense>
    );
  }
  if (showVersions) {
    return (
      <Suspense fallback={<VersionsShell item={item} onBack={closeVersions} />}>
        <VersionsPageLazy item={item} onBack={closeVersions} />
      </Suspense>
    );
  }

  return (
    // The rows' line icons occlude on the rows' own surface.
    <div data-testid={floating ? 'quicklook-info' : 'info-card'} className="flex flex-col gap-4 p-[18px] [--icon-bg:var(--paper-2)]">
      <div className="flex items-center gap-3">
        <ItemGlyph item={item} size={floating ? 'md' : 'lg'} />
        <div className="min-w-0">
          {floating ? (
            <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
              <ItemName name={item.name} type={item.type} context={album ? 'app' : nameContext} />
            </p>
          ) : (
            <InfoName item={item} context={album ? 'app' : nameContext} />
          )}
          <p className="truncate text-[12.5px] text-[var(--ink-2)]">{[kind, size].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      {floating ? null : (
        <>
          {TypePreview ? (
            <Suspense fallback={null}>
              <TypePreview itemId={item.id} />
            </Suspense>
          ) : null}
          <div className="flex gap-2">
            {/* The primary button's text token keeps 4.5:1 on coral-strong in both modes (white fails in dark mode). */}
            {alreadyOpen ? null : <AppLink
              href={hrefOf(item)}
              className="flex h-11 flex-1 items-center justify-center rounded-full bg-[var(--color-button-primary-bg)] text-[15px] font-semibold text-[var(--color-button-primary-text)] hover:bg-[var(--color-button-primary-bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              Open
            </AppLink>}
            <button type="button" onClick={() => useShareDialogStore.getState().open(item)} className={alreadyOpen ? `${OUTLINED} flex-1` : OUTLINED}>
              Share
            </button>
            <button type="button" aria-label="Download" title="Download" onClick={() => downloadItems([item])} className={`${OUTLINED} w-11 !px-0`}>
              <LineIcon name="download" size={18} inherit className="gi-static" />
            </button>
          </div>
        </>
      )}
      {/* A desktop has the description in the folder's own header. */}
      {phone && !floating && item.type === 'folder' && !item.index ? <InfoDescription item={item} /> : null}
      <InfoPeople item={item} />
      <InfoPhoto item={item} onNavigate={onNavigate} />
      <Suspense fallback={null}>
        <PeopleInPhoto item={item} onPhoto={floating} {...(onNavigate ? { onNavigate } : {})} />
      </Suspense>
      <InAlbums item={item} onNavigate={onNavigate} {...(floating ? { testId: 'quicklook-in-albums' } : {})} />
      <PanelSection title="Details">
        {location && !album ? (
          <Property line="folder" label="Folder" testId="prop-location">
            <AppLink href={location.href} onClick={onNavigate} className="truncate rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              {location.name}
            </AppLink>
          </Property>
        ) : null}
        <Property line="recent" label="Modified" testId={floating ? 'quicklook-edited-by' : 'prop-modified'}>
          <When time={item.updated} userId={editorOf(item)} />
        </Property>
        <Property line="upcoming" label="Created" testId="prop-created">
          <When time={item.created} userId={item.createdBy} />
        </Property>
        {size && !album ? (
          <Property line="mydrive" label="Size" testId="prop-size">
            {size}
          </Property>
        ) : null}
        {dimensions ? (
          <Property line="cover" label="Dimensions" testId="prop-dimensions">
            {dimensions}
          </Property>
        ) : null}
        <InfoTags item={item} />
        <LinkedFrom item={item} />
        <InBases item={item} />
      </PanelSection>
      {hasVersions(item) ? <InfoVersions item={item} onOpen={floating && onShowVersions ? onShowVersions : () => setVersionsOpen(true)} /> : null}
      {floating ? null : (
        <section aria-label="Activity" className="flex flex-col gap-2.5">
          <h3 className={KICKER}>Activity</h3>
          <ActivityPanel embedded onShowVersion={() => setVersionsOpen(true)} />
        </section>
      )}
    </div>
  );
}
