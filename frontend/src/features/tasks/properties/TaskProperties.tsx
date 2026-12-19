/**
 * @file TaskProperties.tsx
 * @description The property pills of a task: List, Section (when the list has sections), Due, Time (time of day and length), Priority, Assignee, Repeat and Tags. Each opens its picker; a change is reported as a patch with the follow-on changes already applied (a repeat follows the date, a new list drops the section).
 * Based on planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx (the property rows)
 *
 * One component for the detail pane and the create form: the set properties as solid pills, the unset ones as dashed "Add ..." chips, so both offer the same properties in the same order.
 * Used by: the task detail pane, the task form.
 */
import { ItemName } from '@/items/ui/ItemName';
import { useMemo } from 'react';
import dayjs from 'dayjs';
import { Calendar, CircleCheck, Clock, Flag, Timer, Layers, Repeat, Tag, User } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { Avatar } from '@/items/ui/Avatar';
import { TagBadge } from '@/items/ui/TagBadge';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { describeRecurrence, firstRepeatDay } from '@/lib/recurrenceUtils';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { tasksLists } from '@/stores/selectors/lists';
import { useTaskListDoc } from '@/stores/taskListDocStore';
import { useTaskList } from '@/stores/tasksStore';
import { getUniqueTags, parseTags } from '@/lib/tagUtils';
import { normalizePatch } from '../taskPatch';
import { getTodayISO } from '@/lib/dateUtils';
import { formatDuration, formatMinutes } from '@/lib/taskTime';
import type { RecurrencePattern, Task } from '../types';
import { CalendarPicker } from '../ui/CalendarPicker';
import { dueLabel } from '@/lib/dueLabel';
import { PRIORITIES, priorityColor } from '../ui/priority';
import { useWorkspaceMembers } from '../useWorkspaceMembers';
import { PropertyPills, type FieldSpec } from './PropertyPills';
import { RecurrencePanel } from './RecurrencePanel';
import { TimePanel } from './TimePanel';
import { TagsPanel } from './TagsPanel';

/** A repeat on named weekdays starts on the first of them: the day the task has when it already falls on one, else the next one (and the repeat is anchored there). */
function withFirstDay(recurrence: RecurrencePattern, dueDate: string | undefined): Partial<PropertyValues> {
  if (!dueDate) return { recurrence, dueDate: firstRepeatDay(recurrence) };
  const days = recurrence.weekDays;
  if (recurrence.type !== 'weekly' || !days?.length || days.includes(dayjs(dueDate).day())) return { recurrence };
  const first = firstRepeatDay(recurrence, dayjs(dueDate));
  return { recurrence: { ...recurrence, anchorDate: first }, dueDate: first };
}

export type PropertyValues = Pick<Task, 'list' | 'sectionId' | 'dueDate' | 'dueTime' | 'durationMinutes' | 'priority' | 'assignee' | 'recurrence' | 'tag'>;

interface TaskPropertiesProps {
  values: PropertyValues;
  onChange: (patch: Partial<Task>) => void;
}

/** What the Time row says: "10:00 · 30m", "10:00" or just "30m". */
function timeLabel(values: Pick<Task, 'dueTime' | 'durationMinutes'>): string | undefined {
  const parts = [values.dueTime === undefined ? '' : formatMinutes(values.dueTime), values.durationMinutes === undefined ? '' : formatDuration(values.durationMinutes)].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** The lists as menu entries, under their folder's name. */
function useListEntries(current: string, choose: (list: string) => void): MenuEntry[] {
  const snapshot = useItemsStore(selectSnapshot);
  return useMemo(
    () =>
      tasksLists(snapshot).flatMap((group) =>
        group.lists.map((list, index): MenuEntry => ({
          id: list.id,
          label: list.name,
          nameType: list.type,
          icon: <ItemGlyph item={list} size="sm" />,
          checked: list.id === current,
          ...(index === 0 ? { heading: group.folder ? group.folder.name : 'Tasks', divider: false } : {}),
          onSelect: () => choose(list.id),
        })),
      ),
    [snapshot, current, choose],
  );
}

export function TaskProperties({ values, onChange }: TaskPropertiesProps) {
  const snapshot = useItemsStore(selectSnapshot);
  const list = snapshot.byId[values.list];
  const doc = useTaskListDoc(values.list);
  const tasks = useTaskList();
  const known = useMemo(() => getUniqueTags(tasks), [tasks]);
  const sections = doc?.sections ?? [];
  const section = sections.find((s) => s.id === values.sectionId);
  const tags = parseTags(values.tag);
  const members = useWorkspaceMembers(true);
  const assignee = values.assignee ? members.get(values.assignee) : undefined;

  const apply = (patch: Partial<Task>) => onChange(normalizePatch(values, patch));
  const listEntries = useListEntries(values.list, (id) => apply({ list: id }));

  const ic = (Icon: typeof Clock) => <Icon className="h-4 w-4" strokeWidth={1.7} />;
  const fields: FieldSpec[] = [
    {
      key: 'list',
      icon: ic(CircleCheck),
      label: 'List',
      value: list ? <ItemName name={list.name} type={list.type} /> : undefined,
      panelLabel: 'Choose a list',
      content: (close) => (
        <div className="w-[240px]">
          <MenuList entries={listEntries} onDone={close} />
        </div>
      ),
    },
    ...(sections.length > 0
      ? [
          {
            key: 'section',
            icon: ic(Layers),
            label: 'Section',
            value: section?.name,
            panelLabel: 'Choose a section',
            content: (close: () => void) => (
              <div className="w-[220px]">
                <MenuList
                  onDone={close}
                  entries={[
                    ...sections.map((s): MenuEntry => ({ id: s.id, label: s.name, checked: s.id === values.sectionId, onSelect: () => apply({ sectionId: s.id }) })),
                    { id: 'none', label: 'No section', divider: true, checked: !section, onSelect: () => apply({ sectionId: undefined }) },
                  ]}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      key: 'due',
      icon: ic(Calendar),
      label: 'Due',
      value: values.dueDate ? dueLabel(values.dueDate) : undefined,
      panelLabel: 'Choose a due date',
      content: (close) => (
        <CalendarPicker
          value={values.dueDate}
          onChange={(iso) => {
            apply({ dueDate: iso });
            close();
          }}
          onClear={() => {
            apply({ dueDate: undefined });
            close();
          }}
        />
      ),
    },
    {
      key: 'time',
      icon: ic(Clock),
      label: 'Time',
      value: timeLabel(values),
      panelLabel: 'Choose a time and a length',
      content: (close) => (
        <TimePanel
          time={values.dueTime}
          duration={values.durationMinutes}
          // A time needs a day: giving one to a task with none makes it today's.
          onChange={(patch) => apply(patch.dueTime !== undefined && !values.dueDate ? { ...patch, dueDate: getTodayISO() } : patch)}
          onClose={close}
        />
      ),
    },
    {
      key: 'priority',
      icon: ic(Flag),
      label: 'Priority',
      value: values.priority ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: priorityColor(values.priority) }} aria-hidden="true" />
          {values.priority}
        </span>
      ) : undefined,
      panelLabel: 'Choose a priority',
      content: (close) => (
        <div className="w-[200px]">
          <MenuList
            onDone={close}
            entries={[
              ...PRIORITIES.map((p): MenuEntry => ({
                id: p,
                label: p,
                icon: <Flag className="h-4 w-4" style={{ color: priorityColor(p) }} strokeWidth={1.7} />,
                checked: values.priority === p,
                onSelect: () => apply({ priority: p }),
              })),
              { id: 'none', label: 'No priority', divider: true, checked: !values.priority, onSelect: () => apply({ priority: undefined }) },
            ]}
          />
        </div>
      ),
    },
    {
      key: 'assignee',
      icon: ic(User),
      label: 'Assignee',
      value: values.assignee ? (
        <span className="inline-flex items-center gap-1.5">
          <Avatar userId={values.assignee} name={assignee?.name ?? ''} size="sm" />
          {assignee?.name || 'Assigned'}
        </span>
      ) : undefined,
      panelLabel: 'Choose who the task is assigned to',
      content: (close) => (
        <div className="w-[240px]">
          <MenuList
            onDone={close}
            entries={[
              ...[...members.values()].map((m): MenuEntry => ({
                id: m.user,
                label: m.name || m.email,
                icon: <Avatar userId={m.user} name={m.name || m.email} size="sm" />,
                checked: m.user === values.assignee,
                onSelect: () => apply({ assignee: m.user }),
              })),
              { id: 'unassigned', label: 'Unassigned', divider: members.size > 0, checked: !values.assignee, onSelect: () => apply({ assignee: undefined }) },
            ]}
          />
        </div>
      ),
    },
    {
      key: 'repeat',
      icon: ic(Repeat),
      label: 'Repeat',
      value: values.recurrence ? describeRecurrence(values.recurrence) : undefined,
      panelLabel: 'Choose how the task repeats',
      // Without a due date the repeat gives one: its first day.
      content: (close) => (
        <RecurrencePanel
          value={values.recurrence}
          anchorDate={values.dueDate ?? undefined}
          onChange={(recurrence) => apply(recurrence ? withFirstDay(recurrence, values.dueDate) : { recurrence })}
          onClose={close}
        />
      ),
    },
    {
      key: 'tags',
      icon: ic(Tag),
      label: 'Tags',
      addLabel: 'Add tag',
      value:
        tags.length > 0 ? (
          <span className="flex items-center gap-1">
            {tags.slice(0, 2).map((tag) => (
              <TagBadge key={tag} tag={tag} />
            ))}
            {tags.length > 2 ? <span className="text-xs text-[var(--ink-2)]">+{tags.length - 2}</span> : null}
          </span>
        ) : undefined,
      panelLabel: 'Choose tags',
      content: () => <TagsPanel tags={tags} known={known} onChange={(next) => apply({ tag: next.length > 0 ? next.join(', ') : undefined })} />,
    },
  ];

  const durationField = (): FieldSpec => ({
    key: 'duration',
    icon: ic(Timer),
    label: 'Duration',
    addLabel: 'Add duration',
    value: values.durationMinutes === undefined ? undefined : formatDuration(values.durationMinutes),
    panelLabel: 'Choose a length',
    clear: () => apply({ durationMinutes: undefined }),
    content: (close) => <TimePanel part="length" time={values.dueTime} duration={values.durationMinutes} onChange={apply} onClose={close} />,
  });
  // Backspace on a pill clears its property; the list is always set.
  const clears: Record<string, () => void> = {
    priority: () => apply({ priority: undefined }),
    assignee: () => apply({ assignee: undefined }),
    repeat: () => apply({ recurrence: undefined }),
    tags: () => apply({ tag: undefined }),
    section: () => apply({ sectionId: undefined }),
  };

  // A time needs a day: giving one to a task with none makes it today's.
  const setTime = (patch: { dueTime?: number | undefined; durationMinutes?: number | undefined }) => apply(patch.dueTime !== undefined && !values.dueDate ? { ...patch, dueDate: getTodayISO() } : patch);
  const pillFields = fields.flatMap((field): FieldSpec[] => {
    if (field.key === 'due') {
      // One pill for the day and the time of day ("Today 10:00"); its picker is the calendar with the time row under it.
      const when = values.dueDate ? [dueLabel(values.dueDate), values.dueTime === undefined ? '' : formatMinutes(values.dueTime)].filter(Boolean).join(' ') : undefined;
      return [
        {
          ...field,
          addLabel: 'Add due date',
          value: when,
          panelLabel: 'Choose a due date and time',
          clear: () => apply({ dueDate: undefined }),
          content: (close) => (
            <div className="w-[248px]">
              <CalendarPicker value={values.dueDate} onChange={(iso) => { apply({ dueDate: iso }); close(); }} onClear={() => { apply({ dueDate: undefined }); close(); }} />
              <div className="border-t border-[var(--line)]">
                <TimePanel part="time" time={values.dueTime} duration={values.durationMinutes} onChange={setTime} onClose={close} />
              </div>
            </div>
          ),
        },
      ];
    }
    if (field.key === 'time') {
      // Set, the time lives in the due pill; unset, it is its own chip.
      if (values.dueTime !== undefined) return [];
      return [{ ...field, addLabel: 'Add time', value: undefined, panelLabel: 'Choose a time', content: (close) => <TimePanel part="time" time={values.dueTime} duration={values.durationMinutes} onChange={setTime} onClose={close} /> }];
    }
    return [{ ...field, clear: clears[field.key] }];
  });
  pillFields.push(durationField());
  return <PropertyPills fields={pillFields} />;
}
