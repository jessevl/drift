/**
 * @file TaskDialogs.tsx
 * @description The two task dialogs, mounted once by the shell: the create dialog (opened by the create button, a + on a group or board column, "New task") with Create and Cancel, and the edit dialog used where there is no side panel (a task opened from an embed in a page), which saves as you type. On a phone the create dialog is a bottom sheet (the kit's `FloatingPanel sheet`, as every phone menu and picker) that rides above the keyboard, with a quiet way on to the create sheet for something other than a task.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/GlobalTaskModal.tsx and TaskEditModal.tsx
 *
 * The dialog and the panel are the same editor, which saves as it goes, so neither has Save or Cancel. The create dialog is mounted only while open, so it starts fresh each time.
 * Used by: the app shell.
 */
import { Modal, ModalFooter } from '@frameer/components';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { useKeyboardInset } from '@/app/useKeyboardInset';
import { ChevronRight } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { AddTaskForm } from './AddTaskForm';
import { TaskDetailPane } from './TaskDetailPane';

function CreateSheet() {
  const defaults = useTaskUiStore((s) => s.create);
  const close = useTaskUiStore((s) => s.closeCreate);
  const { bottomInset } = useKeyboardInset();
  if (!defaults) return null;
  return (
    <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={close} label="New task" sheet autoFocus={false} bottomInset={bottomInset} header={
        <div className="flex items-center justify-between gap-2">
          <p className="text-base font-semibold">New task</p>
          {/* A quiet way on to the create sheet, where the head has room for it. */}
          <button
            type="button"
            onClick={() => {
              close();
              useCreateSheetStore.getState().show();
            }}
            className="-mr-2 flex h-11 items-center gap-1 rounded-full px-2 text-[13px] font-medium text-[var(--ink-2)] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            Something else
            <ChevronRight className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      }>
      <AddTaskForm defaults={defaults} onDone={close} />
      <ModalFooter onCancel={close} formId="add-task-form" submitLabel="Create task" />
    </FloatingPanel>
  );
}

function CreateDialog() {
  const defaults = useTaskUiStore((s) => s.create);
  const close = useTaskUiStore((s) => s.closeCreate);
  const phone = useIsMobile();
  if (!defaults) return null;
  if (phone) return <CreateSheet />;
  return (
    <Modal
      isOpen
      onClose={close}
      title="New task"
      size="lg"
      mobileFullScreen={false}
      footer={<ModalFooter onCancel={close} formId="add-task-form" submitLabel="Create task" />}
    >
      <AddTaskForm defaults={defaults} onDone={close} />
    </Modal>
  );
}

function EditDialog() {
  const id = useTaskUiStore((s) => s.editModalId);
  const task = useTasksStore((s) => (id ? s.tasksById[id] : undefined));
  const close = useTaskUiStore((s) => s.closeEditModal);
  if (!id || !task) return null;
  return (
    <Modal isOpen onClose={close} title="Task" size="lg" mobileFullScreen={false}>
      <div className="-mx-5 -mb-5 h-[70vh] max-h-[640px]">
        <TaskDetailPane key={task.id} task={task} onDeleted={close} />
      </div>
    </Modal>
  );
}

export function TaskDialogs() {
  return (
    <>
      <CreateDialog />
      <EditDialog />
    </>
  );
}
