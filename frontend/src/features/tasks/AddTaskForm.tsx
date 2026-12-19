/**
 * @file AddTaskForm.tsx
 * @description The form for a new task: the title (which understands the same tokens as the quick-add line: #list or #tag, @date, !priority, +tag), the property pills (as in the task panel), a description and subtasks, with Create and Cancel. It starts from what the place it was opened from implies (the list, a date, a board column).
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx
 *
 * Editing is the detail pane's (`TaskDetailPane`); this form only creates. Its parts: `TokenInput` (suggestions),
 * `parseQuickAdd` (reading the title), `TaskProperties` (the rows), `SubtaskList`.
 * Used by: the create dialog.
 */
import { useMemo, useState } from 'react';
import { rememberSection } from './quickAdd/lastSection';
import { baseName } from '@/items/registry';
import { FORM_VALIDATION } from '@/lib/config';
import { getTodayISO } from '@/lib/dateUtils';
import { getUniqueTags } from '@/lib/tagUtils';
import type { CreateDefaults } from '@/stores/taskUiStore';
import { useTaskList, useTasksStore } from '@/stores/tasksStore';
import { TaskProperties, type PropertyValues } from './properties/TaskProperties';
import { parseQuickAdd } from './quickAdd/parseQuickAdd';
import { TokenInput } from './quickAdd/TokenInput';
import { SubtaskList } from './SubtaskList';
import { normalizePatch } from './taskPatch';
import type { Subtask, Task } from './types';
import { useInbox, useTaskLists } from './useTaskLists';

interface AddTaskFormProps {
  defaults: CreateDefaults;
  /** Called after the task is created, or on Cancel. */
  onDone: () => void;
}

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';

export function AddTaskForm({ defaults, onDone }: AddTaskFormProps) {
  const lists = useTaskLists();
  const inbox = useInbox();
  const tasks = useTaskList();
  const addTask = useTasksStore((s) => s.addTask);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [chosen, setValues] = useState<PropertyValues>(() => ({
    list: defaults.list ?? '',
    sectionId: defaults.sectionId,
    dueDate: defaults.dueDate,
    dueTime: undefined,
    durationMinutes: undefined,
    priority: defaults.priority,
    assignee: undefined,
    recurrence: undefined,
    tag: defaults.tag,
  }));
  const [saving, setSaving] = useState(false);
  // Until the user picks one, the list is the one the dialog was opened for, else the Inbox: those may still be loading when it opens.
  const values = useMemo<PropertyValues>(() => ({ ...chosen, list: chosen.list || (inbox?.id ?? lists[0]?.id ?? '') }), [chosen, inbox, lists]);

  const quickLists = useMemo(() => lists.map((l) => ({ id: l.id, name: baseName(l) })), [lists]);
  const tags = useMemo(() => getUniqueTags(tasks), [tasks]);

  const submit = async () => {
    if (!title.trim() || saving || !values.list) return;
    setSaving(true);
    const parsed = parseQuickAdd(title, quickLists);
    const merged = normalizePatch(values, {
      ...(parsed.list ? { list: parsed.list } : {}),
      ...(parsed.dueDate ? { dueDate: parsed.dueDate } : {}),
    });
    // A time with no day (typed in the title or chosen) is today's.
    const dueDate = merged.dueDate ?? values.dueDate ?? (parsed.dueTime === undefined && values.dueTime === undefined ? undefined : getTodayISO());
    const dueTime = dueDate ? (parsed.dueTime ?? values.dueTime) : undefined;
    const tag = [...new Set([...(values.tag ?? '').split(',').map((t) => t.trim()).filter(Boolean), ...parsed.tags])].join(', ');
    const input: Omit<Task, 'id' | 'completed'> = {
      list: merged.list ?? values.list,
      title: parsed.title,
      description: description.trim() || undefined,
      dueDate,
      dueTime,
      durationMinutes: parsed.durationMinutes ?? values.durationMinutes,
      priority: parsed.priority ?? values.priority,
      assignee: values.assignee,
      // A section belongs to its list: a list named in the title leaves the chosen section behind.
      sectionId: merged.list && merged.list !== values.list ? undefined : values.sectionId,
      recurrence: parsed.recurrence ?? merged.recurrence ?? values.recurrence,
      subtasks: subtasks.length > 0 ? subtasks : undefined,
      tag: tag || undefined,
    };
    const id = await addTask(input);
    setSaving(false);
    if (id) {
      // The section's own plus counts: the next task typed into the list goes to the same section.
      rememberSection(input.list, input.sectionId);
      onDone();
    }
  };

  return (
    <form
      id="add-task-form"
      className="flex flex-col gap-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="relative">
        <TokenInput
          value={title}
          onValueChange={setTitle}
          onSubmit={() => void submit()}
          lists={quickLists}
          tags={tags}
          placeholder="Task title"
          label="Task title"
          autoFocus
          maxLength={FORM_VALIDATION.TASK_TITLE_MAX_LENGTH}
          listTop="calc(100% + 4px)"
          className="h-11 w-full border-none bg-transparent p-0 text-[19px] font-[650] tracking-[-0.015em] text-[var(--ink)] outline-none placeholder:font-normal placeholder:text-[var(--ink-3)]"
        />
      </div>
      <TaskProperties values={values} onChange={(patch) => setValues((current) => ({ ...current, ...normalizePatch({ ...current, list: current.list || values.list }, patch) }))} />
      <textarea
        aria-label="Description"
        placeholder="Add a description"
        rows={2}
        value={description}
        maxLength={FORM_VALIDATION.TASK_DESCRIPTION_MAX_LENGTH}
        onChange={(event) => setDescription(event.target.value)}
        className="min-h-[40px] w-full resize-y border-none bg-transparent p-0 text-[13.5px] leading-5 text-[var(--ink-2)] outline-none placeholder:text-[var(--ink-3)]"
      />
      <p className={KICKER}>Subtasks</p>
      <SubtaskList subtasks={subtasks} onChange={setSubtasks} />
    </form>
  );
}
