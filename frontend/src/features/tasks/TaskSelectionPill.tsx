/**
 * @file TaskSelectionPill.tsx
 * @description The floating pill at the bottom centre of the stage while several tasks are selected: a coral count with "selected" and a round clear button, then Complete and Move, a rule and Delete last (`--coral-ink`), each with its Drift line drawing. Each applies to every selected task.
 * Based on planneer@a73f6b2:frontend/src/components/tasks/BulkActionBar.tsx
 *
 * Same look as the item selection pill of the drive, both drawn by Frameer's `SelectionPill` on the floating material (`float-surface`, surface.css), so the list reads under it as under the drive's.
 * Used by: the task views.
 */
import { SelectionPill, type SelectionPillAction } from '@frameer/components';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { anchorOf } from '@/items/ui/anchor';
import { useTaskBulkStore } from '@/stores/taskBulkStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useTasksStore } from '@/stores/tasksStore';

const icon = (name: LineName) => <LineIcon name={name} size={20} inherit />;

export function TaskSelectionPill({ ids }: { ids: readonly string[] }) {
  if (ids.length < 1) return null;
  const clear = () => useSelectionStore.getState().clearSelection();
  const actions: SelectionPillAction[] = [
    {
      id: 'complete',
      label: 'Complete',
      icon: icon('complete'),
      onClick: () => {
        const { tasksById, toggleCompleteTasks } = useTasksStore.getState();
        toggleCompleteTasks(ids.filter((id) => tasksById[id] && !tasksById[id].completed));
        clear();
      },
    },
    { id: 'due', label: 'Due', icon: icon('today'), onClick: (el) => useTaskBulkStore.getState().show('due', [...ids], anchorOf(el)) },
    { id: 'tag', label: 'Tag', icon: icon('tag'), onClick: (el) => useTaskBulkStore.getState().show('tag', [...ids], anchorOf(el)) },
    { id: 'assignee', label: 'Assignee', icon: icon('user'), onClick: (el) => useTaskBulkStore.getState().show('assignee', [...ids], anchorOf(el)) },
    { id: 'priority', label: 'Priority', icon: icon('flag'), onClick: (el) => useTaskBulkStore.getState().show('priority', [...ids], anchorOf(el)) },
    { id: 'move', label: 'Move', icon: icon('moveto'), onClick: () => useDestinationPickerStore.getState().requestTasks([...ids]) },
    {
      id: 'delete',
      label: 'Delete',
      icon: icon('trash'),
      danger: true,
      ruleBefore: true,
      onClick: () => {
        useTasksStore.getState().deleteTasks([...ids]);
        clear();
      },
    },
  ];
  // A toast ("Tagged 3 tasks") rises above the pill by the shell's contract (the kit's pill carries `data-lifts-toasts`); the pill stays where it is.
  return <SelectionPill count={ids.length} onClear={clear} actions={actions} clearLabel="Clear" testId="task-selection-pill" className="float-surface" />;
}
