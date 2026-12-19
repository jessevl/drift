/**
 * @file AppShell.tsx
 * @description The signed-in app: on desktop, Frameer's AppFrame (the rail on the canvas, then one card holding the docked pane under its heading, the stage, the side panel and the docked bar; the pane's heading and the bar read as one line, so the bar's breadcrumb starts below the view while the pane docks); the command palette and the navigation blocker. On phones the rail becomes a bottom tab bar, the pane a drawer and the side panel a bottom sheet; on the drive routes the pane stacks above the stage.
 * Based on planneer@a73f6b2:frontend/src/routes/__root.tsx (the layout part)
 *
 * The route's view renders in the stage through the outlet. Used by: the root layout.
 */
import { useUndoShortcut } from '@/items/actions/toastUndo';
import { useEffect, useRef, type ReactNode } from 'react';
import { Outlet, useLocation } from '@tanstack/react-router';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { X } from '@/items/icons/lucide';
import { FocusHost } from '@/features/focus/FocusHost';
import { DropOverlay } from '@/features/drive/upload/DropOverlay';
import { UploadHost } from '@/features/drive/upload/UploadHost';
import { UploadTray } from '@/features/drive/upload/UploadTray';
import { useShortcutsKey } from '@/features/settings/useShortcutsKey';
import { ItemOverlays } from '@/items/ItemOverlays';
import { OfficePaneHeading, OfficeSectionPane } from '@/items/office/OfficeSectionPane';
import { useFieldIntoView } from './shell/useFieldIntoView';
import { usePressedFeedback } from './shell/usePressedFeedback';
import { PhoneOfflinePill } from '@/sync/PhoneOfflinePill';
import { usePhoneChromeInset } from './shell/usePhoneChromeInset';
import { useStageScrollMark } from './shell/useStageScrollMark';
import { useShareDialogPreload } from '@/items/sharing/preloadShare';
import { useSurfacePreload } from './useSurfacePreload';
import { QuickLookHost } from '@/items/quicklook/QuickLookHost';
import { useItemsStore } from '@/stores/itemsStore';
import { useRevealStore } from '@/stores/revealStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useUIStore } from '@/stores/uiStore';
import { CommandPalette } from '@/features/search/CommandPalette';
import { LazyOverlays } from './LazyOverlays';
import { NavigationBlocker } from './NavigationBlocker';
import { AppTabBar } from './shell/AppTabBar';
import { MobileDrawer } from '@frameer/shell/MobileDrawer';
import { PhoneViewSwitch } from '@frameer/shell/PhoneViewSwitch';
import { DriveSwitch } from './shell/DriveSwitch';
import { showsDriveSwitch } from './shell/driveSwitchPaths';
import { StageToolsProvider, useRegisteredStageTools } from '@frameer/shell/stageTools';
import { PWAInstallBanner } from './pwa/PWAInstallBanner';
import { useShareTarget } from './pwa/useShareTarget';
import { useOfflineFiles } from '@/offline/useOfflineFiles';
import { usePaper } from '@frameer/lib/paper';
import { DrivePane } from './shell/panes/DrivePane';
import { PhotosPane } from './shell/panes/PhotosPane';
import { PagesPane } from './shell/panes/PagesPane';
import { TasksPane } from './shell/panes/TasksPane';
import { WhiteboardsPane } from './shell/panes/WhiteboardsPane';
import { BasesPane } from './shell/panes/BasesPane';
import { SettingsPane } from './shell/panes/SettingsPane';
import { ViewPaneHeading } from './shell/panes/PaneHeadings';
import { AppFrame } from '@frameer/shell/AppFrame';
import { usePaneFromStore } from '@frameer/shell/usePane';
import { paneShown } from '@frameer/shell/BarTools';
import { AppRail } from './shell/AppRail';
import { AppSidePanel } from './shell/AppSidePanel';
import { AppStageStatus } from './shell/AppStageStatus';
import { AppDockedBar } from './shell/AppDockedBar';
import { PhoneStageHeader } from './shell/PhoneStageHeader';
import { useFullWindowShortcut } from './shell/fullWindow';
import { useRecordOpenedPlace } from './shell/useRecordOpenedPlace';
import { getView, itemIdOfPath, viewOfPath, type ViewId } from './shell/views';
import { useRouterNavigation } from './useRouterNavigation';
import { useUploadDestination } from './shell/useUploadDestination';
import { useWorkspaceSync } from './useWorkspaceSync';

function PaneFor({ view }: { view: ViewId }) {
  switch (view) {
    case 'drive':
      return <DrivePane />;
    case 'photos':
      return <PhotosPane />;
    case 'pages':
      return <PagesPane />;
    case 'tasks':
      return <TasksPane />;
    case 'whiteboards':
      return <WhiteboardsPane />;
    case 'bases':
      return <BasesPane />;
    case 'settings':
      return <SettingsPane />;
  }
}

/** ⌘K / Ctrl+K opens the palette from anywhere. */
function usePaletteShortcut() {
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(!useUIStore.getState().paletteOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPaletteOpen]);
}

/** ⌘\ (Ctrl+\) collapses or restores the docked pane, and opens or closes the floating one (with Shift it is full window). */
function usePaneShortcut(toggle: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key === '\\') {
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);
}

/**
 * The stage. On a phone: the pill header and the display switch float over the content (the create button is in the tab
 * bar); lists scroll under them and the tab bar and rest clear of both at the ends. On desktop the docked bar sits over
 * the stage's card (see AppDockedBar), so the content starts below it but scrolls under it; a page's cover runs up under
 * the bar, and the status line floats over the foot on the same material.
 */
function Stage({ children, mobile, pathname, destinationName, showFocus, onBrowse, browseLabel }: { children: ReactNode; pathname: string; mobile: boolean; destinationName: () => string; showFocus: boolean; onBrowse?: () => void; browseLabel?: string }) {
  const nav = useRouterNavigation();
  // The upload tray's "Show": open the file's folder when another one is open, then ask its list to scroll to the file and flash it.
  const showUploaded = async (id: string, folderId: string) => {
    if (folderId !== (nav.currentFolderId ?? '')) await nav.goToDrive(folderId || undefined);
    useRevealStore.getState().reveal(id);
  };
  const stage = useRef<HTMLElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  const scrollBox = useRef<HTMLDivElement>(null);
  useStageScrollMark(scrollBox);
  const switchShown = useRegisteredStageTools().some((tool) => tool.phoneSwitch) || (mobile && showsDriveSwitch(pathname));
  usePhoneChromeInset(stage, chrome, mobile, switchShown);
  return (
    <main ref={stage} id="main" tabIndex={-1} data-phone={mobile ? '' : undefined} className="relative flex min-h-0 min-w-0 flex-1 flex-col outline-none">
      {/* Phone: the header and the display switch float over the stage (one material); lists scroll under them and rest clear of them at the top. */}
      {mobile ? (
        <div ref={chrome} className="absolute inset-x-0 top-0 z-30">
          <PhoneStageHeader showFocus={showFocus} onBrowse={onBrowse} browseLabel={browseLabel} />
          <PhoneViewSwitch />
          <DriveSwitch pathname={pathname} />
          {/* In the chrome block, so the inset takes its height while it shows and nothing under the bar is covered. */}
          <PhoneOfflinePill />
        </div>
      ) : null}
      {/* A view that scrolls on its own insets its scroll container (lib/stageScroll) at the top, and at the bottom by the rule in surface.css; any other scrolls here, under the bars. The box knows which by `data-has-stage-scroll` (useStageScrollMark), not by a `:has()` rule. */}
      <div ref={scrollBox} className={`min-h-0 flex-1 overflow-y-auto [scroll-padding-top:var(--stage-top)] [&:not([data-has-stage-scroll])]:pt-[var(--stage-top)] [&:not([data-has-stage-scroll])]:pb-[var(--stage-bottom)] ${mobile ? '[--stage-bottom:var(--phone-bottom,112px)] [--stage-top:var(--phone-top,58px)]' : '[--stage-bottom:36px] [--stage-top:var(--bar-height)]'}`}>{children}</div>
      <DropOverlay fallbackName={destinationName} />
      <UploadTray mobile={mobile} onOpen={(id) => void nav.goToItem(id)} onShow={(id, folderId) => void showUploaded(id, folderId)} />
      {/* Desktop: the status line floats over the foot of the stage on the one material; content scrolls under it and rests clear of it. */}
      {mobile ? null : <AppStageStatus />}
    </main>
  );
}

export function AppShell() {
  useWorkspaceSync();
  useOfflineFiles();
  useShareTarget();
  // Paper and a breath of light: the grain and the hour's wash on the paper surfaces.
  usePaper();
  usePaletteShortcut();
  useUndoShortcut();
  useShareDialogPreload();
  useSurfacePreload();
  useShortcutsKey();
  const isMobile = useIsMobile();
  usePressedFeedback(isMobile);
  useFieldIntoView(isMobile);
  const getDestination = useUploadDestination();
  const destinationName = () => getDestination().name;
  const { pathname } = useLocation();
  const itemId = itemIdOfPath(pathname);
  const itemType = useItemsStore((s) => (itemId ? s.byId[itemId]?.type : undefined));
  const view = viewOfPath(pathname, itemType);
  const hasPane = getView(view).hasPane;
  // Opening an item drops a selection made in another listing, so nothing stale lingers in the side panel.
  useEffect(() => {
    if (itemId) useSelectionStore.getState().clearSelection();
  }, [itemId]);

  const pane = usePaneFromStore(useUIStore, {
    collapsed: 'paneCollapsed',
    open: 'compactPaneOpen',
    setOpen: 'setCompactPaneOpen',
    toggleCollapsed: 'togglePane',
    toggleOpen: 'toggleCompactPane',
    openOnHover: 'openPaneOnHover',
    closeOnLeave: 'closePaneOnLeave',
  });
  usePaneShortcut(pane.toggle);
  useFullWindowShortcut(!isMobile);
  useRecordOpenedPlace(pathname);
  const paletteOpen = useUIStore((s) => s.paletteOpen);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  const drawerOpen = useUIStore((s) => s.drawerOpen);
  const setDrawerOpen = useUIStore((s) => s.setDrawerOpen);

  const skipLink = (
    <a href="#main" className="sr-only z-[400] rounded-full bg-[var(--paper)] px-4 py-2 text-sm text-[var(--ink)] focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
      Skip to content
    </a>
  );

  return (
    <StageToolsProvider>
      {skipLink}
      {isMobile ? (
        <div className="paper-surface flex h-dvh flex-col bg-[var(--canvas)]">
          <Stage mobile pathname={pathname} destinationName={destinationName} showFocus={view === 'tasks'} onBrowse={hasPane ? () => setDrawerOpen(true) : undefined} browseLabel={`Browse ${getView(view).label.toLowerCase()}`}>
            <Outlet />
          </Stage>
          <AppTabBar activeView={view} onBrowse={hasPane ? () => setDrawerOpen(true) : undefined} />
          <MobileDrawer isOpen={drawerOpen && hasPane} onClose={() => setDrawerOpen(false)} title={getView(view).label} closeIcon={<X className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />}>
            {/* Following a link in the pane (a folder, a page, a list) closes the drawer. */}
            <div onClick={(event) => (event.target as HTMLElement).closest('a') && setDrawerOpen(false)}>
              <PaneFor view={view} />
            </div>
          </MobileDrawer>
        </div>
      ) : (
        // The pane docks in the card at its left, or floats over the stage on compact windows (768 to 1100 px) and while collapsed, so the content keeps its width.
        // The pane's heading (the view's name and its "+") is a row in line with the docked bar, so the breadcrumb leaves the view out while the pane docks.
        // An open presentation takes the pane over for its slides (OfficeSectionPane).
        <AppFrame
          rail={<AppRail activeView={view} pathname={pathname} hover={pane.hover} />}
          pane={hasPane ? <OfficeSectionPane fallback={<PaneFor view={view} />} /> : undefined}
          paneHeading={hasPane ? <OfficePaneHeading docked={pane.docked} fallback={<ViewPaneHeading view={view} docked={pane.docked} />} /> : undefined}
          paneState={pane}
          paneLabel="Sidebar"
        >
          {/* The stage and the side panel under one docked bar, which spans them but not the pane. */}
          <Stage mobile={false} pathname={pathname} destinationName={destinationName} showFocus={view === 'tasks'}>
            <Outlet />
          </Stage>
          <AppSidePanel />
          <AppDockedBar showFocus={view === 'tasks'} paneDocked={hasPane && pane.docked} pane={hasPane ? { shown: paneShown(pane), toggle: pane.toggle } : undefined} />
        </AppFrame>
      )}
      {isMobile ? <AppSidePanel /> : null}
      <PWAInstallBanner />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <NavigationBlocker />
      <UploadHost getDestination={getDestination} />
      <ItemOverlays />
      <QuickLookHost />
      <FocusHost />
      <LazyOverlays />
    </StageToolsProvider>
  );
}
