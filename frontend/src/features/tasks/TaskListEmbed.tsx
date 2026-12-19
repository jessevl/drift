/**
 * @file TaskListEmbed.tsx
 * @description The embed of a `.dtasks` file inside a page: a live, interactive mini list. Its header names the list (a link to it), each open task has its circle (tick it to complete it, right there; a repeating task creates its next one), a task title opens the edit dialog, and a field adds a task. Completed tasks fold under "n done".
 * Based on planneer@a73f6b2:frontend/src/components/pages/CardPreviewTasks.tsx
 *
 * It reads and writes the same store as the full view, so a tick here shows at once in every other view of the list.
 * Used by: the embed slot of the `tasks` type (the page editor's item embed).
 */
import { ItemName } from '@/items/ui/ItemName';
import { shownName } from '@/items/registry';
import { useMemo, useState } from 'react';
import { ItemGlyph } from '@/items/ItemGlyph';
import { itemHref } from '@/items/hrefs';
import { AppLink } from '@frameer/shell/AppLink';
import { useItemsStore } from '@/stores/itemsStore';
import { sortTasks } from '@/stores/selectors/tasks';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTaskList, useTasksStore } from '@/stores/tasksStore';
import { DateBadge } from './ui/DateBadge';
import { TaskCheckbox } from './ui/TaskCheckbox';

const MAX_OPEN = 8;

export function TaskListEmbed({ itemId }: { itemId: string }) {
  const list = useItemsStore((s) => s.byId[itemId]);
  const all = useTaskList();
  const [title, setTitle] = useState('');
  const [showDone, setShowDone] = useState(false);
  const mine = useMemo(() => all.filter((t) => t.list === itemId), [all, itemId]);
  const open = useMemo(() => sortTasks(mine.filter((t) => !t.completed), 'date', 'asc'), [mine]);
  const done = useMemo(() => mine.filter((t) => t.completed), [mine]);

  if (!list) return <p className="text-sm text-[var(--ink-2)]">This task list is not available.</p>;

  const add = async () => {
    if (!title.trim()) return;
    if (await useTasksStore.getState().addTask({ list: itemId, title })) setTitle('');
  };
  const row = (task: (typeof mine)[number]) => (
    <li key={task.id} data-testid="embed-task" className="flex items-center gap-3 border-b border-[var(--line)] px-3 py-2 last:border-b-0">
      <TaskCheckbox size="sm" completed={task.completed} priority={task.priority} label={task.completed ? `Mark “${task.title}” not done` : `Complete “${task.title}”`} onChange={() => useTasksStore.getState().toggleComplete(task.id)} />
      <button type="button" onClick={() => useTaskUiStore.getState().openEditModal(task.id)} className={`min-w-0 flex-1 truncate rounded text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${task.completed ? 'text-[var(--ink-2)] line-through' : 'text-[var(--ink)]'}`}>
        {task.title}
      </button>
      <DateBadge date={task.dueDate} time={task.dueTime} completed={task.completed} />
    </li>
  );

  return (
    <section aria-label={`Tasks in ${shownName(list.name, list.type)}`} data-testid="task-list-embed" className="overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
      <header className="flex items-center gap-2 border-b border-[var(--line)] bg-[var(--paper-2)] px-3 py-2">
        <ItemGlyph item={list} size="sm" />
        <AppLink href={itemHref(list.id)} className="min-w-0 flex-1 truncate rounded text-sm font-medium text-[var(--ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <ItemName name={list.name} type={list.type} />
        </AppLink>
        <span className="text-xs tabular-nums text-[var(--ink-2)]">{open.length} open</span>
      </header>
      <ul aria-label="Open tasks">{open.slice(0, MAX_OPEN).map(row)}</ul>
      {open.length > MAX_OPEN ? <p className="px-3 py-2 text-xs text-[var(--ink-2)]">and {open.length - MAX_OPEN} more in the list</p> : null}
      {open.length === 0 ? <p className="px-3 py-3 text-sm text-[var(--ink-2)]">Nothing left to do.</p> : null}
      {done.length > 0 ? (
        <>
          <button type="button" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)} className="w-full border-t border-[var(--line)] px-3 py-2 text-left text-xs text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            {done.length} done
          </button>
          {showDone ? <ul aria-label="Completed tasks">{done.map(row)}</ul> : null}
        </>
      ) : null}
      <input
        aria-label={`Add a task to ${shownName(list.name, list.type)}`}
        placeholder="Add a task"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void add();
          }
        }}
        className="w-full border-t border-[var(--line)] bg-transparent px-3 py-2 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
      />
    </section>
  );
}
