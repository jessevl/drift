/**
 * @file BulkTaskPicker.tsx
 * @description The pickers of the bulk actions (a popover on the button, a sheet on a phone; the selection stays after a change): Due (the calendar with Today, Tomorrow, Weekend and Next week), Tag (switch tags on or off for every selected task), Assignee and Priority. One floating panel, opened through `taskBulkStore`; each choice is one change with one Undo toast.
 * Used by: the task collection.
 */
import { useMemo } from 'react';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { Flag } from '@/items/icons/lucide';
import { Avatar } from '@/items/ui/Avatar';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { getUniqueTags, parseTags } from '@/lib/tagUtils';
import { useTaskBulkStore } from '@/stores/taskBulkStore';
import { useTasksStore, useTaskList } from '@/stores/tasksStore';
import { dueMessage, taskCount, withTag } from './bulkEdits';
import { TagsPanel } from './properties/TagsPanel';
import type { Task } from './types';
import { CalendarPicker } from './ui/CalendarPicker';
import { PRIORITIES, priorityColor } from './ui/priority';
import { useWorkspaceMembers } from './useWorkspaceMembers';

function Body({ kind, ids, close }: { kind: 'due' | 'tag' | 'assignee' | 'priority'; ids: string[]; close: () => void }) {
  const tasks = useTaskList();
  const members = useWorkspaceMembers(kind === 'assignee');
  const chosen = useTasksStore((s) => s.tasksById);
  const picked = ids.flatMap((id) => chosen[id] ?? []);
  const known = useMemo(() => getUniqueTags(tasks), [tasks]);
  const patch = (updates: Partial<Task> | ((task: Task) => Partial<Task>), message: string) => {
    // The selection stays until Escape or the x, so Due then Tag then Priority does not mean selecting again.
    useTasksStore.getState().patchTasks(ids, updates, message);
  };

  if (kind === 'due') {
    const same = picked.every((t) => t.dueDate === picked[0]?.dueDate) ? picked[0]?.dueDate : undefined;
    return (
      <CalendarPicker
        value={same}
        onChange={(iso) => {
          patch({ dueDate: iso }, dueMessage(ids, iso));
          close();
        }}
        onClear={() => {
          patch({ dueDate: undefined }, `Cleared the date of ${taskCount(ids.length)}`);
          close();
        }}
      />
    );
  }
  if (kind === 'tag') {
    const onAll = picked.length === 0 ? [] : parseTags(picked[0]?.tag).filter((tag) => picked.every((t) => parseTags(t.tag).includes(tag)));
    return (
      <TagsPanel
        tags={onAll}
        known={known}
        onChange={(next) => {
          const added = next.filter((tag) => !onAll.includes(tag));
          const removed = onAll.filter((tag) => !next.includes(tag));
          const change = (task: Task) => ({ tag: removed.reduce((tag, name) => withTag(tag, name, false), added.reduce((tag, name) => withTag(tag, name, true), task.tag)) });
          patch(change, `Tagged ${taskCount(ids.length)}`);
        }}
      />
    );
  }
  if (kind === 'assignee') {
    const current = picked.every((t) => t.assignee === picked[0]?.assignee) ? picked[0]?.assignee : undefined;
    const entries: MenuEntry[] = [
      ...[...members.values()].map((m): MenuEntry => ({
        id: m.user,
        label: m.name || m.email,
        icon: <Avatar userId={m.user} name={m.name || m.email} size="sm" />,
        checked: m.user === current,
        onSelect: () => patch({ assignee: m.user }, `Assigned ${taskCount(ids.length)} to ${m.name || m.email}`),
      })),
      { id: 'unassigned', label: 'Unassigned', divider: members.size > 0, checked: !current, onSelect: () => patch({ assignee: undefined }, `Unassigned ${taskCount(ids.length)}`) },
    ];
    return (
      <div className="w-[240px]">
        <MenuList entries={entries} onDone={close} />
      </div>
    );
  }
  const current = picked.every((t) => t.priority === picked[0]?.priority) ? picked[0]?.priority : undefined;
  return (
    <div className="w-[200px]">
      <MenuList
        onDone={close}
        entries={[
          ...PRIORITIES.map((p): MenuEntry => ({
            id: p,
            label: p,
            icon: <Flag className="h-4 w-4" style={{ color: priorityColor(p) }} strokeWidth={1.7} />,
            checked: current === p,
            onSelect: () => patch({ priority: p }, `Priority ${p.toLowerCase()} for ${taskCount(ids.length)}`),
          })),
          { id: 'none', label: 'No priority', divider: true, checked: !current, onSelect: () => patch({ priority: undefined }, `Cleared the priority of ${taskCount(ids.length)}`) },
        ]}
      />
    </div>
  );
}

const LABELS = { due: 'Choose a due date', tag: 'Choose tags', assignee: 'Choose who the tasks are assigned to', priority: 'Choose a priority' } as const;

export function BulkTaskPicker() {
  const open = useTaskBulkStore((s) => s.open);
  const close = useTaskBulkStore((s) => s.close);
  const phone = useIsMobile();
  if (!open) return null;
  return (
    <FloatingPanel anchor={open.anchor} onClose={close} label={LABELS[open.kind]} className="max-h-[420px] overflow-y-auto" sheet={phone}>
      <Body kind={open.kind} ids={open.ids} close={close} />
    </FloatingPanel>
  );
}
