/**
 * @file InternalLinkCard.tsx
 * @description The internal link block's card: the linked item's glyph, its current name and a type chip on one line. A click opens the item. A mention of a task (made with `@`) shows the task's current title and whether it is done; a click opens its list with the task in the side panel. An item or task that is not on this device (or was deleted) shows the name stored with the link, dimmed.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/InternalLinkRender.tsx
 * Used by: page-editor's link block.
 *
 * A link points at any item, or at one task. Opening an item goes through the
 * type registry (`/i/<id>`), so each type shows its own view.
 */
import { shownName } from '@/items/registry';
import { useCallback } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { CheckSquare, Square } from '@/items/icons/lucide';
import { cn } from '@frameer/lib/design-system';
import { ItemGlyph } from '@/items/ItemGlyph';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { useItemsStore } from '@/stores/itemsStore';
import { openTaskInPanel } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { hrefOf } from '@/items/hrefs';

/** What the card reads from the block's props. */
export interface InternalLinkTarget {
  linkedId?: string;
  taskId?: string;
  title?: string;
}

export function InternalLinkCard({ linkedId, taskId, title: storedTitle }: InternalLinkTarget) {
  const navigate = useNavigate();
  const item = useItemsStore((s) => (linkedId ? s.byId[linkedId] : undefined));
  const task = useTasksStore((s) => (taskId ? s.tasksById[taskId] : undefined));
  const taskList = useItemsStore((s) => (task ? s.byId[task.list] : undefined));
  const available = taskId ? task !== undefined : item !== undefined;

  const open = useCallback(
    (event: React.MouseEvent | React.KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (task) {
        void navigate({ to: taskList ? hrefOf(taskList) : '/tasks/inbox' }).then(() => openTaskInPanel(task.id));
      } else if (item) {
        void navigate({ to: hrefOf(item) });
      }
    },
    [item, task, taskList, navigate],
  );

  const title = task ? task.title : item ? shownName(item.name, item.type) : storedTitle || (taskId ? 'Unknown task' : 'Unknown item');
  const TaskIcon = task?.completed ? CheckSquare : Square;

  return (
    <div
      role="link"
      tabIndex={0}
      aria-disabled={!available}
      aria-label={available ? `Open ${title}` : `${title} (not available)`}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === 'Enter') open(event);
      }}
      className={cn(
        'yoopta-plugin-card group my-1 px-3 py-2 rounded-lg select-none',
        'border border-solid transition-all duration-150 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none',
        available ? 'cursor-pointer border-[var(--line)]' : 'border-dashed border-[var(--line-2)] opacity-60',
      )}
    >
      <div className="flex items-center gap-2">
        {task ? <TaskIcon className="h-5 w-5 flex-none p-0.5 text-[var(--ink-2)]" aria-hidden="true" /> : item ? <ItemGlyph item={item} size="sm" /> : null}
        <span className={cn('flex-1 truncate text-sm text-[var(--ink)]', !available && 'italic', task?.completed && 'line-through')}>{title}</span>
        {task || item ? <span className="flex-shrink-0 rounded-full bg-[var(--paper-3)] px-2 py-0.5 text-xs text-[var(--ink-2)]">{task ? 'Task' : item ? kindLabel(glyphKindOf(item)) : ''}</span> : null}
      </div>
    </div>
  );
}
