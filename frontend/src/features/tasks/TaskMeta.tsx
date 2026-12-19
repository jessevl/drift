/**
 * @file TaskMeta.tsx
 * @description The quiet line of details under a task's title, shared by the list rows and the Anytime rows of Today so both show the same properties in the same style: due date (with its time), repeat, length, subtasks (1/3), tags, the assignee and the list as a small glyph with muted text. Properties a task does not have are left out. Priority is not repeated here: the ring of the row carries it. `sameDay` leaves out the day when the group or page already names it (a day group of Upcoming, Today), keeping only the time.
 *
 * Used by: TaskRow, AnytimeColumn.
 */
import { Repeat } from '@/items/icons/lucide';
import type { Item } from '@/items/types';
import { Avatar } from '@/items/ui/Avatar';
import { ItemName } from '@/items/ui/ItemName';
import { TagBadge } from '@/items/ui/TagBadge';
import { formatDuration, formatMinutes } from '@/lib/taskTime';
import { useTaskChangesStore } from '@/stores/taskChangesStore';
import type { Task } from './types';
import { DateBadge } from './ui/DateBadge';
import { ListGlyph } from './ListGlyph';
import { LineCopy } from './ui/glyphCopies';
import { repeatLabel, visibleTags } from './ui/repeatLabel';
import { SubtaskBadge } from './ui/SubtaskBadge';
import { useWorkspaceMembers } from './useWorkspaceMembers';

export function TaskMeta({ task, list, sameDay = false, nowrap = false, className = '' }: { task: Task; list?: Item | undefined; sameDay?: boolean; nowrap?: boolean; className?: string }) {
  const subtasks = task.subtasks ?? [];
  const { shown: tags, more } = visibleTags(task.tag, 2);
  const members = useWorkspaceMembers(Boolean(task.assignee));
  const assignee = task.assignee ? members.get(task.assignee) : undefined;
  const changedBy = useTaskChangesStore((s) => s.byTask[task.id]);
  return (
    <span className={`flex ${nowrap ? 'flex-nowrap whitespace-nowrap' : 'flex-wrap'} items-center gap-x-3 gap-y-1 text-[12.5px] text-[var(--ink-2)] ${className}`}>
      {sameDay ? (
        task.dueTime !== undefined ? (
          <span className="tabular-nums" title="Time">
            {formatMinutes(task.dueTime)}
          </span>
        ) : null
      ) : (
        <DateBadge date={task.dueDate} time={task.dueTime} completed={task.completed} />
      )}
      {task.recurrence ? (
        <span className="inline-flex items-center gap-1" title="Repeats">
          <LineCopy name="repeat" color="var(--ink-2)" className="h-[13px] w-[13px]">
            <Repeat className="h-[13px] w-[13px]" aria-hidden="true" />
          </LineCopy>
          {repeatLabel(task.recurrence)}
        </span>
      ) : null}
      {task.durationMinutes ? (
        <span className="tabular-nums" title="Length">
          {formatDuration(task.durationMinutes)}
        </span>
      ) : null}
      <SubtaskBadge total={subtasks.length} completed={subtasks.filter((s) => s.completed).length} />
      {tags.map((tag) => (
        <TagBadge key={tag} tag={tag} />
      ))}
      {more > 0 ? <span className="text-xs">+{more}</span> : null}
      {task.assignee ? (
        <span className="inline-flex items-center gap-1">
          <Avatar userId={task.assignee} name={assignee?.name ?? ''} size="sm" label={assignee?.name ? `Assigned to ${assignee.name}` : 'Assigned'} />
          {assignee?.name ? <span className="truncate">{assignee.name}</span> : null}
        </span>
      ) : null}
      {changedBy ? (
        <span data-testid="changed-by" className="inline-flex items-center gap-1 rounded-full bg-[var(--paper-3)] px-2 py-px text-[11.5px] text-[var(--ink-2)]" title={`${changedBy} changed this since you last had the list open`}>
          changed by {changedBy}
        </span>
      ) : null}
      {list ? (
        <span className="inline-flex min-w-0 items-center gap-[5px]">
          <ListGlyph list={list} />
          <ItemName name={list.name} type={list.type} />
        </span>
      ) : null}
    </span>
  );
}
