/**
 * @file TaskViewTools.tsx
 * @description The tools of a Tasks view, all in the docked bar: the display switch (List, Board; Today has none), then Group (grouping, saved views, sections, reset), Sort and Filter as one quiet group of icons (each names its value in its label; a dot while filters apply), Save view while a landing's filter is on, the Find field, and the coral New task. The panels open under their buttons. A phone has no bar: Group, Sort, Filter and List / Board are in the header's More menu, and Find (with Save view) sits at the end of the quick-add row.
 * Merged from planneer@a73f6b2:frontend/src/components/layout/SortFilterViewBar.tsx and components/ui/SavedViewsBar.tsx
 *
 * `useTaskViewTools` registers the bar tools for as long as the view is mounted and returns what the view draws itself: the open panel, and on a phone the Find button (and Save view) for the end of the quick-add row.
 * Used by: the tasks landing and the task list view.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { SquarePlus } from '@/items/icons/lucide';
import type { LineName } from '@frameer/icons/LineIcon';
import { mainActionOf } from '@/app/shell/createActions';
import { useCreate } from '@/app/shell/useCreate';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { OPEN_FILTER_EVENT } from './filterEvent';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import type { SavedViewActions } from './SavedViews';
import { SaveViewChip, type SaveViewActions } from './SaveViewChip';
import { TaskPanel } from './TaskViewPanel';
import { useWorkspaceMembers } from './useWorkspaceMembers';
import { GROUP_LABELS, SORT_LABELS } from './taskViewMenus';
import { TaskFindField } from './TaskFindField';
import { countActiveFilters, type GroupBy, type TaskView, type TaskViewMode } from './viewConfig';
import { useIsMobile } from '@frameer/shell/useShellMode';

export interface TaskViewToolsOptions {
  view: TaskView;
  onChange: (patch: Partial<TaskView>) => void;
  onReset: () => void;
  /** Tags to filter by. */
  tags: readonly string[];
  groupings: readonly GroupBy[];
  /** Only a task list keeps saved views (in its document). */
  saved?: SavedViewActions | undefined;
  onManageSections?: (() => void) | undefined;
  /** A landing view keeps its filter as a saved view in the Tasks pane (Today is one fixed view and does not). */
  saveView?: SaveViewActions | undefined;
  /** Today: one fixed view, so no display switch, and only Filter (no Group or Sort). */
  today?: boolean | undefined;
}

export type Panel = { kind: 'sort' | 'filter' | 'view'; anchor: PanelAnchor };

const MODES: ReadonlyArray<{ mode: TaskViewMode; label: string; line: LineName }> = [
  { mode: 'list', label: 'List', line: 'list' },
  { mode: 'board', label: 'Board', line: 'board' },
];

export function useTaskViewTools({ view, onChange, onReset, tags, groupings, saved, onManageSections, today, saveView }: TaskViewToolsOptions): ReactNode {
  const memberMap = useWorkspaceMembers(true);
  const members = useMemo(() => [...memberMap.values()].map((m) => ({ id: m.user, name: m.name || m.email })), [memberMap]);
  const [panel, setPanel] = useState<Panel | null>(null);
  const filterCount = countActiveFilters(view);
  const { run: runCreate } = useCreate();
  const phone = useIsMobile();
  // The agenda only exists on Today, which shows nothing else; stored anywhere else it reads as the list.
  const shown: TaskViewMode = view.mode === 'agenda' ? 'list' : view.mode;
  const showSave = saveView !== undefined && (filterCount > 0 || saveView.name !== undefined);
  const openKind = panel?.kind;

  // The docked bar of Tasks: the display switch, the view's own tools, Find, then the add.
  const tools = useMemo<StageTool[]>(
    () => [
      ...(today ? [] : MODES).map<StageTool>(({ mode, label, line }) => ({ id: `mode-${mode}`, label, line, section: 'View as', active: shown === mode, onClick: () => onChange({ mode }) })),
      ...(today
        ? []
        : [
            { id: 'group', label: `Group: ${groupLabel(view.groupBy)}`, line: 'group' as const, section: 'Arrange', active: openKind === 'view', onClick: (anchor: PanelAnchor) => setPanel({ kind: 'view', anchor }) },
            { id: 'sort', label: `Sort: ${SORT_LABELS[view.sortBy]}`, line: 'sort' as const, section: 'Arrange', active: openKind === 'sort', onClick: (anchor: PanelAnchor) => setPanel({ kind: 'sort', anchor }) },
          ]),
      { id: 'filter', label: filterCount > 0 ? `Filter: ${filterCount} applied` : 'Filter', line: 'filter' as const, section: 'Arrange', dot: filterCount > 0, active: openKind === 'filter', onClick: (anchor: PanelAnchor) => setPanel({ kind: 'filter', anchor }) },
      // Controls of their own: they stay out of the phone's More menu (the phone draws them beside quick add).
      ...(showSave && saveView ? [{ id: 'save-view', label: 'Save view', desktopOnly: true, node: <SaveViewChip key="save-view" actions={saveView} />, onClick: () => undefined }] : []),
      { id: 'find', label: 'Find', desktopOnly: true, node: <TaskFindField key="find" />, onClick: () => undefined },
      { id: 'add-task', label: 'New task', text: 'New task', motion: 'new', icon: SquarePlus, desktopOnly: true, onClick: () => void runCreate(mainActionOf('tasks')) },
    ],
    [today, shown, onChange, runCreate, view.groupBy, view.sortBy, openKind, filterCount, showSave, saveView],
  );
  useStageTools(tools);

  // "Change filter" in an empty state opens the Filter panel under its button.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const from = event instanceof CustomEvent && event.detail instanceof HTMLElement ? event.detail : null;
      if (from) setPanel({ kind: 'filter', anchor: anchorOf(from) });
    };
    window.addEventListener(OPEN_FILTER_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_FILTER_EVENT, onOpen);
  }, []);

  const panelNode = panel ? <TaskPanel panel={panel} view={view} onChange={onChange} onReset={onReset} tags={tags} members={members} groupings={groupings} saved={saved} onManageSections={onManageSections} onClose={() => setPanel(null)} /> : null;
  return (
    <>
      {phone ? (
        // Level with the middle of the quick-add field (56 px) beside it.
        <div className="flex flex-none items-center gap-2 pt-1.5" role="group" aria-label="Find">
          {showSave && saveView ? <SaveViewChip actions={saveView} /> : null}
          <TaskFindField compact />
        </div>
      ) : null}
      {panelNode}
    </>
  );
}

/** The grouping as the Group button names it: "Due date", "None". */
function groupLabel(groupBy: GroupBy): string {
  return GROUP_LABELS[groupBy].replace('No grouping', 'None');
}
