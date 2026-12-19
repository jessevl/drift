/**
 * @file TaskPanelHeading.tsx
 * @description The words above the task panel in the docked bar: "Task in Renovation plan" for the task that is open, or "Task" when none is. The panel is one scroll without tabs, so the bar says what it holds.
 *
 * Used by: the side panel's docked-bar header (registered in SidePanel.tsx).
 */
import { useSubjectItem } from '@/app/shell/panels/useSubjectItem';
import { baseName } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';

export function TaskPanelHeading() {
  const id = useTaskUiStore((s) => s.selectedTaskId);
  const activityOnly = useTaskUiStore((s) => s.activityOnly && !s.selectedTaskId);
  const subject = useSubjectItem();
  const listName = useItemsStore((s) => {
    const task = id ? useTasksStore.getState().tasksById[id] : undefined;
    const list = task ? s.byId[task.list] : undefined;
    return list ? baseName(list) : '';
  });
  if (activityOnly) return <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--ink-2)]">{subject ? `Activity in ${baseName(subject)}` : 'Activity'}</span>;
  return <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--ink-2)]">{listName ? `Task in ${listName}` : 'Task'}</span>;
}
