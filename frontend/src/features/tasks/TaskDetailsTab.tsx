/**
 * @file TaskDetailsTab.tsx
 * @description The side panel in the tasks context, one scroll without tabs: the task highlighted in the list (title, description, details, subtasks, links, activity, Delete and the saved state), or a quiet prompt when none is, with the open task list's own activity under it.
 * Based on planneer@a73f6b2:frontend/src/hooks/useTaskPaneState.ts
 *
 * The editor saves as it goes, so the tab
 * just shows the task the task UI store names. A task that no longer exists (deleted elsewhere) reads as none.
 * Used by: the side panel (registered in SidePanel.tsx).
 */
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { ActivityPanel } from '@/app/shell/panels/ActivityPanel';
import { useSubjectItem } from '@/app/shell/panels/useSubjectItem';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { TaskDetailPane } from './TaskDetailPane';

export function TaskDetailsTab() {
  const id = useTaskUiStore((s) => s.selectedTaskId);
  const task = useTasksStore((s) => (id ? s.tasksById[id] : undefined));
  const subject = useSubjectItem();
  const activityOnly = useTaskUiStore((s) => s.activityOnly);
  const activityPerson = useTaskUiStore((s) => s.activityPerson);
  if (!task && activityOnly && subject?.type === 'tasks') return (
      <div className="px-[18px] pb-[18px] pt-3">
        <ActivityPanel embedded limit={1000} person={activityPerson} onPerson={(next) => useTaskUiStore.getState().setActivityPerson(next)} />
      </div>
    );
  if (!task) {
    return (
      <>
        <EmptyState kind="tasks" size="panel" testId="task-details-empty" title="Select a task" className={subject?.type === 'tasks' ? 'min-h-[300px]' : 'h-full min-h-[320px]'}>
          Choose a task from the list to see and edit its details.
        </EmptyState>
        {subject?.type === 'tasks' ? <ActivityPanel /> : null}
      </>
    );
  }
  return (
    <div className="h-full min-h-[480px]">
      <TaskDetailPane key={task.id} task={task} onDeleted={() => useTaskUiStore.getState().selectTask(null)} />
    </div>
  );
}
