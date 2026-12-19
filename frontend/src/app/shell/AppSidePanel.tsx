/**
 * @file AppSidePanel.tsx
 * @description Drift's side panel, on Frameer's: one scroll without tabs whose content depends on the context (route and item type): the info pane for files, folders, pages and whiteboards, task details, a base's page. Frameer's SidePanel owns the shell (the slide, the bottom sheet on phones, the scroll under the docked bar); what Drift passes in is the panel of the context (`children`) and its heading (`heading`, and the docked bar's half through `SidePanelContextHeading`). Home never shows it, so the desk has the room: the panel slides away on the way in and back on the way out, and whether it is open stays as it was.
 * Ported from planneer@a73f6b2:frontend/src/components/layout/UnifiedSidepanel.tsx
 *
 * Panels come from sidePanelConfig. Used by: the app shell and the docked bar.
 */
import { lazy, Suspense, useMemo } from 'react';
import { useLocation } from '@tanstack/react-router';
import { ChromeIcon } from '@frameer/components/ui/ChromeIcons';
import { PanelToggle } from '@frameer/shell/BarTools';
import { SidePanel } from '@frameer/shell/SidePanel';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { TaskDetailsTab } from '@/features/tasks/TaskDetailsTab';
import { TaskPanelHeading } from '@/features/tasks/TaskPanelHeading';
import { BasePanelHeading } from '@/features/bases/panel/BasePanelHeading';
import { useItemsStore } from '@/stores/itemsStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { ItemGlyph } from '@/items/ItemGlyph';
import { asListed } from '@/items/pageFolders';
import { ItemName } from '@/items/ui/ItemName';
import { InfoPanel } from './panels/InfoPanel';
import { useSubjectItem } from './panels/useSubjectItem';
import { getSidePanel, registerSidePanel, resolveSidePanelContext } from './sidePanelConfig';
import { isSettingsPath, itemIdOfPath } from './views';
import { useTaskUrl } from './taskUrl';

const BaseTab = lazy(() => import('@/features/bases/panel/BaseSidePanel').then((m) => ({ default: m.BaseSidePanel })));

registerSidePanel({ id: 'info', label: 'Info', Component: InfoPanel });
// On a phone the task sheet's first chip already names the list, so its heading row ("Task in Groceries") would only repeat it.
registerSidePanel({ id: 'details', label: 'Details', Component: TaskDetailsTab, Heading: TaskPanelHeading, sheetHeading: false });
// The heading says what the panel shows (About, a record, a field or settings); the label, the phone sheet's own title, stays general so the two never repeat.
registerSidePanel({ id: 'base', label: 'Base', Component: BaseTab, Heading: BasePanelHeading });

/** The item's glyph and name: the heading of the one-scroll info pane. */
function PanelTitle({ label }: { label: string }) {
  const item = useSubjectItem();
  return (
    <div className="flex h-[30px] min-w-0 flex-1 items-center gap-2 pl-1" data-testid="side-panel-title">
      {item ? <ItemGlyph item={item} size="sm" /> : null}
      <h2 className="min-w-0 truncate text-[14.5px] font-semibold text-[var(--ink)]">{item ? <ItemName name={asListed(item).name} type={item.type} /> : label}</h2>
    </div>
  );
}

/** The panel of the current context. */
function useSidePanelDef() {
  const { pathname } = useLocation();
  const itemId = itemIdOfPath(pathname);
  const item = useItemsStore((s) => (itemId ? s.byId[itemId] : undefined));
  return useMemo(() => getSidePanel(resolveSidePanelContext(pathname, item)), [pathname, item]);
}

/** The panel's heading, in the docked bar on desktop and at the top of the sheet on a phone: the panel's own, else the item's glyph and name (as in the design's one-scroll info pane), else its label as a title. */
export function SidePanelContextHeading() {
  const panel = useSidePanelDef();
  if (!panel) return null;
  const Heading = panel.Heading;
  if (Heading) return <Heading />;
  if (panel.id === 'info') return <PanelTitle label={panel.label} />;
  return (
    <h2 id={`side-panel-${panel.id}`} className="min-w-0 flex-1 truncate pl-1 text-[14.5px] font-semibold text-[var(--ink)]">
      {panel.label}
    </h2>
  );
}

/** Shows or hides the side panel: at the end of the bar's tools while the panel is closed, above the panel while it is open. The glyph is the Lucide panel icon. */
export function SidePanelToggle() {
  const open = useNavigationStore((s) => s.sidePanelOpen);
  const toggle = useNavigationStore((s) => s.toggleSidePanel);
  return <PanelToggle open={open} onToggle={toggle} icon={<ChromeIcon name="panelRight" className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />} />;
}

/** The panel of the context, in Frameer's shell: attached to the stage's card on desktop (it slides), a bottom sheet on a phone. Home and Settings have nothing to show in it, so `enabled` is off there. */
export function AppSidePanel() {
  const open = useNavigationStore((s) => s.sidePanelOpen);
  const setOpen = useNavigationStore((s) => s.setSidePanelOpen);
  const { pathname } = useLocation();
  const panel = useSidePanelDef();
  const activityOnly = useTaskUiStore((s) => s.activityOnly && !s.selectedTaskId);
  const phone = useIsMobile();
  const selected = useTaskUiStore((s) => s.selectedTaskId);
  const hasTask = useTasksStore((s) => (selected ? s.tasksById[selected] !== undefined : false));
  const Content = panel?.Component;
  useTaskUrl(panel?.id === 'details');
  // On a phone the task panel is a sheet over the list: it shows a task (or a list's activity) or nothing. The open state is
  // remembered across reloads, so a reload after a task was open would otherwise bring back an empty "Select a task" sheet;
  // a link that names a task (`?task=`) still opens it, once the task is in.
  const emptySheet = phone && panel?.id === 'details' && !activityOnly && !hasTask;
  return (
    <SidePanel
      open={open && !emptySheet}
      enabled={pathname !== '/' && !isSettingsPath(pathname)}
      onClose={() => setOpen(false)}
      label={panel?.id === 'details' && activityOnly ? 'Activity' : (panel?.label ?? 'Details')}
      // A panel can drop the sheet's heading row (`sheetHeading: false`); the docked bar's heading on a desktop is not affected. The task sheet keeps it for the activity view, whose heading names the list.
      heading={phone && panel?.sheetHeading === false && !activityOnly ? false : <SidePanelContextHeading />}
      phone="sheet"
      requireContent={false}
      slide
      paper={false}
      // The task panel scrolls its own form under the bar (stageScroll in TaskDetailPane), so the body adds no inset of its own.
      padded={panel?.id !== 'details'}
      scrollContainer={panel?.id !== 'details'}
    >
      {Content ? (
        <Suspense fallback={null}>
          <Content />
        </Suspense>
      ) : null}
    </SidePanel>
  );
}
