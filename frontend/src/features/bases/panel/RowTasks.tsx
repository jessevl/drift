/**
 * @file RowTasks.tsx
 * @description The tasks of a record in the record panel: the tasks made from it (each opens its list with the task), and "Create task", which makes a task in a chosen task list (the Inbox first) titled after the record and linked back to it, so the task shows "From <base> › <record>". The list joins what the server knows with the tasks this device made, so a task made offline shows at once.
 * Used by: the record panel.
 */
import { useEffect, useMemo, useState } from 'react';
import { Select } from '@frameer/components/ui';
import { toastError } from '@frameer/components';
import { useRouter } from '@tanstack/react-router';
import { fetchRowTasks, type RowTask } from '@/api/baseConnectedApi';
import { Check, Plus } from '@/items/icons/lucide';
import { hrefOf } from '@/items/hrefs';
import { useItemsStore } from '@/stores/itemsStore';
import { useRowTaskStore } from '@/stores/rowTaskStore';
import { useTasksStore } from '@/stores/tasksStore';
import { openTaskInPanel } from '@/stores/taskUiStore';
import { CONTROL } from '../fields/controls';

const LINK = 'flex h-8 items-center gap-1.5 self-start rounded-lg px-1 text-[13px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

interface Props {
  baseId: string;
  baseName: string;
  rowId: string;
  title: string;
  readOnly: boolean;
}

export function RowTasks({ baseId, baseName, rowId, title, readOnly }: Props) {
  const router = useRouter();
  const byId = useItemsStore((s) => s.byId);
  const tasksById = useTasksStore((s) => s.tasksById);
  const [server, setServer] = useState<RowTask[]>([]);
  const [draft, setDraft] = useState<{ title: string; list: string } | null>(null);
  // "Create task…" from the row's menu opens the form here until it is used or cancelled.
  const asked = useRowTaskStore((s) => s.pending === rowId);

  const lists = useMemo(
    () =>
      Object.values(byId)
        .filter((item) => item.type === 'tasks' && !item.deleted && !item.hidden)
        .sort((a, b) => Number(b.system === 'inbox') - Number(a.system === 'inbox') || a.name.localeCompare(b.name)),
    [byId],
  );

  useEffect(() => {
    let live = true;
    fetchRowTasks(baseId, rowId).then(
      (list) => live && setServer(list),
      () => live && setServer([]),
    );
    return () => {
      live = false;
    };
  }, [baseId, rowId]);

  const form = draft ?? (asked ? { title, list: lists[0]?.id ?? '' } : null);
  const setForm = (next: { title: string; list: string } | null) => {
    useRowTaskStore.getState().take(rowId);
    setDraft(next);
  };

  const shown = useMemo(() => {
    const out = new Map<string, { id: string; title: string; completed: boolean; list: string }>();
    for (const t of server) out.set(t.id, t);
    for (const t of Object.values(tasksById)) {
      if (t.linkedItems?.some((link) => link.type === 'row' && link.id === rowId)) out.set(t.id, { id: t.id, title: t.title, completed: t.completed, list: t.list });
    }
    return [...out.values()].sort((a, b) => Number(a.completed) - Number(b.completed));
  }, [server, tasksById, rowId]);

  const create = async () => {
    if (!form || form.title.trim() === '' || !form.list) return;
    const label = `${baseName} › ${title || 'Untitled'}`;
    try {
      const id = await useTasksStore.getState().addTask({ list: form.list, title: form.title.trim(), linkedItems: [{ type: 'row', id: rowId, base: baseId, title: label }] });
      if (!id) throw new Error('Could not create the task');
      setForm(null);
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not create the task');
    }
  };

  return (
    <div className="flex flex-col gap-1.5" data-testid="row-tasks">
      {shown.length === 0 && !form ? <p className="text-sm text-[var(--ink-2)]">No tasks made from this record.</p> : null}
      {shown.length > 0 ? (
        <ul aria-label="Tasks from this record" className="flex flex-col gap-0.5">
          {shown.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                onClick={() => {
                  router.history.push(hrefOf({ id: task.list, type: 'tasks' }));
                  openTaskInPanel(task.id);
                }}
                className={`flex min-h-8 w-full items-center gap-2 rounded-lg px-1 text-left text-[13px] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${task.completed ? 'text-[var(--ink-2)] line-through' : 'text-[var(--ink)]'}`}
              >
                <span className="flex h-4 w-4 flex-none items-center justify-center rounded-full border border-[var(--line-2)]">{task.completed ? <Check className="h-3 w-3" aria-hidden="true" /> : null}</span>
                <span className="truncate">{task.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {form ? (
        <div className="flex flex-col gap-1.5" role="group" aria-label="New task">
          <input aria-label="Task title" autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && void create()} className={`${CONTROL} h-8`} />
          <Select aria-label="Task list" value={form.list} onChange={(v) => setForm({ ...form, list: v })} className={`${CONTROL} h-8`}>
            {lists.map((list) => (
              <Select.Option key={list.id} value={list.id}>
                {list.name.replace(/\.dtasks$/, '')}
              </Select.Option>
            ))}
          </Select>
          <div className="flex gap-2">
            <button type="button" onClick={() => void create()} disabled={form.title.trim() === '' || !form.list} className="h-8 rounded-full bg-[var(--coral-strong)] px-3.5 text-[13px] font-semibold text-[var(--color-button-primary-text)] hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              Create task
            </button>
            <button type="button" onClick={() => setForm(null)} className="h-8 rounded-full px-3 text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              Cancel
            </button>
          </div>
        </div>
      ) : !readOnly ? (
        <button type="button" className={LINK} onClick={() => setForm({ title, list: lists[0]?.id ?? '' })}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Create task
        </button>
      ) : null}
    </div>
  );
}
