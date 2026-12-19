/**
 * @file useStartFocus.ts
 * @description What starting a focus session does, from the Focus button or the phone's More menu: it starts on the task open in the side panel, if it is still to do, else on the first task due.
 * Used by: FocusPill, the phone tools (on Tasks the tree button takes Focus's place in the pill, so Focus moves into More).
 */
import { useDueTasks } from '@/stores/dueTasks';
import { usePomodoroStore } from '@/stores/pomodoroStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';

/** Returns the start: names the task to focus on (unless one is named already) and starts the timer. */
export function useStartFocus(): () => void {
  const focusTaskTitle = usePomodoroStore((s) => s.focusTaskTitle);
  const startTimer = usePomodoroStore((s) => s.startTimer);
  const setFocusTask = usePomodoroStore((s) => s.setFocusTask);
  const due = useDueTasks();
  return () => {
    const openId = useTaskUiStore.getState().selectedTaskId;
    const open = openId ? useTasksStore.getState().tasksById[openId] : undefined;
    const first = open && !open.completed ? open : due[0];
    if (first && !focusTaskTitle) setFocusTask(first.id, first.title);
    startTimer();
  };
}
