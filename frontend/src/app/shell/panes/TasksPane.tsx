/**
 * @file TasksPane.tsx
 * @description The Tasks pane: Inbox, Today, Upcoming and All tasks with counts, then the person's saved Views ("Due this week" and "Waiting on me" to begin with), then the real folder tree trimmed to the folders that hold task lists, each list with its open count.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the Tasks sections)
 *
 * Used by: the app shell.
 */
import { useCallback, useMemo } from 'react';
import { getCurrentUserId } from '@/api/client';
import { useLocation } from '@tanstack/react-router';
import type { LineName } from '@frameer/icons/LineIcon';
import type { Item } from '@/items/types';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { countSavedView, todayCountLabel } from '@/stores/selectors/tasks';
import { useTaskSavedViewsStore } from '@/stores/taskSavedViewsStore';
import { useTaskList } from '@/stores/tasksStore';
import { getTodayISO } from '@/lib/dateUtils';
import { systemFolder } from '../createActions';
import { Tree } from '../tree/Tree';
import type { TreeRowData } from '../tree/treeKeys';
import { TASK_FILTERS, type TaskFilter } from '../views';
import { useTaskCounts } from '../taskCounts';
import { tasksLists } from '@/stores/selectors/lists';
import { LinkList, PaneFrame, PaneIcon, PaneSection } from './PaneParts';
import { TypeTreeSection } from './TypeTreeSection';
import { baseName } from '@/items/registry';
import { useRowsReady } from '@/lib/useRowsReady';

const FILTERS: Record<TaskFilter, { label: string; icon: LineName }> = {
  inbox: { label: 'Inbox', icon: 'inbox' },
  today: { label: 'Today', icon: 'today' },
  upcoming: { label: 'Upcoming', icon: 'upcoming' },
  all: { label: 'All tasks', icon: 'alltasks' },
};

/** What each count of the pane counts: open tasks, and which of them (Today's says its two parts, `todayCountLabel`). */
const COUNT_MEANING: Record<string, string> = { inbox: ' in the Inbox', upcoming: ' due today or later', all: ' in all lists' };

export function TasksPane() {
  const { pathname } = useLocation();
  const snapshot = useItemsStore(selectSnapshot);
  const counts = useTaskCounts();
  const inbox = systemFolder(snapshot, 'inbox');
  const activeView = useLocation({ select: (l) => (typeof l.search === 'object' && l.search !== null && 'view' in l.search ? String((l.search as { view?: unknown }).view) : '') });
  const savedViews = useTaskSavedViewsStore((s) => s.views);
  const tasks = useTaskList();
  const me = getCurrentUserId() ?? '';
  // The folder tree (a glyph per list) is drawn a background render after the views above it, so opening the app paints in two short steps, not one long one.
  const treeReady = useRowsReady('tasks-pane');

  // Saved filters: a bookmark row per view with how many open tasks it shows.
  const viewRows: TreeRowData[] = useMemo(() => {
    const live = new Set(tasksLists(snapshot).flatMap((group) => group.lists.map((list) => list.id)));
    const today = getTodayISO();
    return savedViews.map((saved) => ({
      key: `view-${saved.id}`,
      depth: 0,
      label: saved.name,
      href: `/tasks/${saved.base}?view=${saved.id}`,
      icon: <PaneIcon name="filter" />,
      count: countSavedView(tasks, live, inbox?.id ?? null, today, saved.base, saved.view, me),
      current: pathname === `/tasks/${saved.base}` && activeView === saved.id,
    }));
  }, [savedViews, tasks, snapshot, inbox?.id, pathname, activeView, me]);

  const filters: TreeRowData[] = TASK_FILTERS.map((filter) => {
    const { label, icon } = FILTERS[filter];
    return {
      key: filter,
      depth: 0,
      label,
      href: `/tasks/${filter}`,
      icon: <PaneIcon name={icon} />,
      count: counts[filter],
      // Today's count is the day's tasks plus the overdue ones; say both, so 42 does not read as a disagreement with Today's 28.
      countTitle: filter === 'today' ? todayCountLabel(counts) : `${counts[filter]} open ${counts[filter] === 1 ? 'task' : 'tasks'}${COUNT_MEANING[filter]}`,
      current: pathname === `/tasks/${filter}` && activeView === '',
      // Dropping a task on Inbox moves it to the Inbox list.
      ...(filter === 'inbox' && inbox ? { taskDrop: { listId: inbox.id, name: 'Inbox' } } : {}),
    };
  });

  // The Inbox list is the Inbox row above, not one of the lists. Each list shows its open count and takes dropped tasks.
  const skipInbox = useCallback((item: Item) => item.system === 'inbox', []);
  const forList = useCallback(
    (list: Item): Partial<TreeRowData> => ({ count: counts.byList[list.id] ?? 0, taskDrop: { listId: list.id, name: baseName(list) } }),
    [counts.byList],
  );

  return (
    <PaneFrame>
      <LinkList label="Task views" rows={[...filters, { key: 'logbook', depth: 0, label: 'Logbook', href: '/tasks/logbook', icon: <PaneIcon name="calcheck" />, current: pathname === '/tasks/logbook' }]} />
      {viewRows.length > 0 ? (
        <PaneSection title="Views">
          <Tree label="Saved views" rows={viewRows} />
        </PaneSection>
      ) : null}
      {treeReady ? <TypeTreeSection view="tasks" label="Task lists" empty="No task lists yet." skip={skipInbox} folderCounts={false} forItem={forList} /> : null}
    </PaneFrame>
  );
}
