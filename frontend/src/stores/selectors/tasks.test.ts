/**
 * @file tasks.test.ts
 * @description Tests the task selectors: the counts of the pane (open tasks of live lists), the landing views, filtering, sorting, grouping by date, priority, list, section and tag, and what dropping a task onto a group changes.
 * Ported from planneer@a73f6b2:frontend/src/lib/selectors.ts (the task parts; Planneer had no tests for them)
 *
 * Used by: Vitest.
 */
import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import type { Task } from '@/features/tasks/types';
import { DEFAULT_TASK_FILTER_OPTIONS } from '@/features/tasks/viewConfig';
import { makeItem } from '@/test-utils/items';
import { NO_SECTION, NO_TAG, type TaskGroup, applyTaskFilterOptions, todayCounts, thisWeekRange, selectDueTasks, collectTaskTags, computeTaskDropUpdates, countTasks, todayCountLabel, nextTasks, taskListStats, groupTasksBy, inLiveLists, sortTasks, sortTasksWithinGroups, tasksOfLanding } from './tasks';

const TODAY = '2026-10-09';
const today = dayjs(TODAY);

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, list: 'work', title: id, completed: false, ...extra });

describe('countTasks', () => {
  const list = (listId: string, dueDate?: string, completed = false) => ({ list: listId, dueDate, completed });
  const tasks = [
    list('inbox'),
    list('inbox', '2026-10-09'),
    list('work', '2026-10-01'),
    list('work', '2026-10-09T09:30:00Z'),
    list('work', '2026-10-20'),
    list('home', '2026-12-01'),
    list('work', '2026-10-09', true),
    list('inbox', '', true),
    list('trashed', '2026-10-09'),
  ];
  const live = new Set(['inbox', 'work', 'home']);

  it('counts open tasks only: today includes overdue, upcoming is today and later', () => {
    expect(countTasks(tasks, live, 'inbox', TODAY)).toEqual({ inbox: 2, today: 3, upcoming: 4, all: 6, overdue: 1, byList: { inbox: 2, work: 3, home: 1 } });
  });

  it('words the Today count as due today and overdue', () => {
    expect(todayCountLabel({ today: 42, overdue: 14 })).toBe('28 due today, 14 overdue');
    expect(todayCountLabel({ today: 3, overdue: 0 })).toBe('3 due today');
  });

  it('leaves out the tasks of lists that are not live (trashed lists keep their tasks)', () => {
    expect(countTasks([list('trashed', '2026-10-09')], live, 'inbox', TODAY).all).toBe(0);
  });

  it('has no inbox count without an inbox list', () => {
    expect(countTasks(tasks, live, null, TODAY).inbox).toBe(0);
  });

  it('counts nothing for no tasks', () => {
    expect(countTasks([], live, 'inbox', TODAY)).toEqual({ inbox: 0, today: 0, overdue: 0, upcoming: 0, all: 0, byList: {} });
  });
});

describe('tasksOfLanding', () => {
  const tasks = [task('a', { list: 'inbox' }), task('b', { dueDate: '2026-10-08' }), task('c', { dueDate: '2026-10-09' }), task('d', { dueDate: '2026-10-10' }), task('e')];
  const ids = (list: Task[]) => list.map((t) => t.id);

  it('inbox is the tasks of the inbox list', () => {
    expect(ids(tasksOfLanding(tasks, 'inbox', 'inbox', TODAY))).toEqual(['a']);
    expect(ids(tasksOfLanding(tasks, 'inbox', null, TODAY))).toEqual([]);
  });

  it('today is overdue and due today; upcoming is today and later; all is everything', () => {
    expect(ids(tasksOfLanding(tasks, 'today', 'inbox', TODAY))).toEqual(['b', 'c']);
    expect(ids(tasksOfLanding(tasks, 'upcoming', 'inbox', TODAY))).toEqual(['c', 'd']);
    expect(ids(tasksOfLanding(tasks, 'all', 'inbox', TODAY))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('inLiveLists drops the tasks of trashed lists', () => {
    expect(ids(inLiveLists([task('a', { list: 'x' }), task('b', { list: 'y' })], new Set(['x'])))).toEqual(['a']);
  });
});

describe('applyTaskFilterOptions', () => {
  const tasks = [
    task('a', { priority: 'High', tag: 'work, urgent', dueDate: '2026-10-01' }),
    task('b', { priority: 'Low', tag: 'home' }),
    task('c', { dueDate: '2026-10-20' }),
  ];
  const run = (opts: Partial<typeof DEFAULT_TASK_FILTER_OPTIONS>) => applyTaskFilterOptions(tasks, { ...DEFAULT_TASK_FILTER_OPTIONS, ...opts }, TODAY, 'u1').map((t) => t.id);

  it('filters by priority, tag and due date', () => {
    expect(run({})).toEqual(['a', 'b', 'c']);
    expect(run({ priorities: ['High'] })).toEqual(['a']);
    expect(run({ tags: ['urgent'] })).toEqual(['a']);
    expect(run({ dueDateFilter: 'overdue' })).toEqual(['a']);
    expect(run({ dueDateFilter: 'has_due' })).toEqual(['a', 'c']);
    expect(run({ dueDateFilter: 'no_due' })).toEqual(['b']);
  });

  it('filters by assignee and by the week', () => {
    // TODAY is read from the file; the week runs Monday to Sunday around it.
    const week = [
      task('mon', { dueDate: thisWeekRange(TODAY)[0], assignee: 'u1' }),
      task('sun', { dueDate: thisWeekRange(TODAY)[1] }),
      task('next', { dueDate: dayjs(thisWeekRange(TODAY)[1]).add(1, 'day').format('YYYY-MM-DD'), assignee: 'u2' }),
      task('none'),
    ];
    const go = (opts: Partial<typeof DEFAULT_TASK_FILTER_OPTIONS>, me = 'u1') => applyTaskFilterOptions(week, { ...DEFAULT_TASK_FILTER_OPTIONS, ...opts }, TODAY, me).map((t) => t.id);
    expect(go({ dueDateFilter: 'this_week' })).toEqual(['mon', 'sun']);
    expect(go({ assignees: ['u1', 'u2'] })).toEqual(['mon', 'next']);
    expect(go({ assignees: ['u1'], dueDateFilter: 'this_week' })).toEqual(['mon']);
    // "me" is whoever is looking, so a view means the same for each person.
    expect(go({ assignees: ['me'] }, 'u1')).toEqual(['mon']);
    expect(go({ assignees: ['me'] }, 'u2')).toEqual(['next']);
    expect(go({ assignees: ['me'], dueDateFilter: 'this_week' }, 'u2')).toEqual([]);
    expect(go({ assignees: ['me'] }, '')).toEqual([]);
    expect(go({ dueDateFilter: 'next_7' }).every((id) => id !== 'none')).toBe(true);
  });

  it('collects the tags in use', () => {
    expect(collectTaskTags(tasks)).toEqual(['home', 'urgent', 'work']);
  });
});

describe('sortTasks', () => {
  it('sorts by date with undated last, and by priority', () => {
    const tasks = [task('none'), task('late', { dueDate: '2026-10-20' }), task('soon', { dueDate: '2026-10-10' })];
    expect(sortTasks(tasks, 'date').map((t) => t.id)).toEqual(['soon', 'late', 'none']);
    const prio = [task('l', { priority: 'Low' }), task('h', { priority: 'High' }), task('n')];
    expect(sortTasks(prio, 'priority').map((t) => t.id)).toEqual(['h', 'l', 'n']);
    expect(sortTasks(prio, 'priority', 'desc').map((t) => t.id)).toEqual(['l', 'h', 'n']);
  });

  it('breaks ties by manual order, ascending whatever the direction', () => {
    const tasks = [task('b', { order: 2048 }), task('a', { order: 1024 })];
    expect(sortTasks(tasks, 'title', 'asc').map((t) => t.id)).toEqual(['a', 'b']);
    expect(sortTasks([task('x', { order: 2 }), task('y', { order: 1 })], 'priority', 'desc').map((t) => t.id)).toEqual(['y', 'x']);
  });

  it('orders tasks with the same order by title, then id, whatever the input order', () => {
    const tasks = [task('z', { order: 1, title: 'Read' }), task('y', { order: 1, title: 'Call' }), task('x', { order: 1, title: 'Call' })];
    expect(sortTasks(tasks, 'priority').map((t) => t.id)).toEqual(['x', 'y', 'z']);
    expect(sortTasks([...tasks].reverse(), 'priority').map((t) => t.id)).toEqual(['x', 'y', 'z']);
  });

  it('does not change the input', () => {
    const tasks = [task('b'), task('a')];
    sortTasks(tasks, 'title');
    expect(tasks.map((t) => t.id)).toEqual(['b', 'a']);
  });
});

describe('groupTasksBy', () => {
  const lists = [makeItem({ id: 'work', type: 'tasks', name: 'Work.dtasks' }), makeItem({ id: 'home', type: 'tasks', name: 'Home.dtasks' })];
  const context = { lists, sections: [{ id: 's1', name: 'Todo', order: 0 }] };
  const ids = (groups: TaskGroup[], key: string) => groups.find((g) => g.key === key)?.tasks.map((t) => t.id);

  it('groups by date, in order, keeping every date group', () => {
    const groups = groupTasksBy([task('a', { dueDate: '2026-10-01' }), task('b', { dueDate: TODAY }), task('c')], 'date', today, context);
    expect(groups.map((g) => g.key)).toEqual(['overdue', 'today', 'tomorrow', 'thisWeek', 'nextWeek', 'later', 'notPlanned']);
    expect(ids(groups, 'overdue')).toEqual(['a']);
    expect(ids(groups, 'today')).toEqual(['b']);
    expect(ids(groups, 'notPlanned')).toEqual(['c']);
  });

  it('groups by priority', () => {
    const groups = groupTasksBy([task('a', { priority: 'High' }), task('b')], 'priority', today, context);
    expect(groups.map((g) => g.key)).toEqual(['high', 'medium', 'low', 'none']);
    expect(ids(groups, 'high')).toEqual(['a']);
    expect(ids(groups, 'none')).toEqual(['b']);
  });

  it('groups by list, in the lists order, naming unknown lists', () => {
    const groups = groupTasksBy([task('a', { list: 'home' }), task('b', { list: 'gone' })], 'list', today, context);
    expect(groups.map((g) => g.key)).toEqual(['work', 'home', 'gone']);
    expect(groups.find((g) => g.key === 'home')?.label).toBe('Home');
    expect(groups.find((g) => g.key === 'gone')?.label).toBe('Unknown list');
  });

  it('keeps ids that look like numbers in order', () => {
    const numeric = [makeItem({ id: '20', type: 'tasks', name: 'B.dtasks' }), makeItem({ id: '3', type: 'tasks', name: 'A.dtasks' })];
    expect(groupTasksBy([], 'list', today, { lists: numeric, sections: [] }).map((g) => g.key)).toEqual(['20', '3']);
  });

  it('groups by section, putting unknown sections with the unsectioned', () => {
    const groups = groupTasksBy([task('a', { sectionId: 's1' }), task('b', { sectionId: 'removed' }), task('c')], 'section', today, context);
    expect(ids(groups, 's1')).toEqual(['a']);
    expect(ids(groups, NO_SECTION)).toEqual(['b', 'c']);
  });

  it('puts "No section" before the sections, so what still needs sorting comes first', () => {
    const groups = groupTasksBy([task('a', { sectionId: 's1' })], 'section', today, context);
    expect(groups[0]?.key).toBe(NO_SECTION);
    expect(groups.map((g) => g.key)).toEqual([NO_SECTION, ...context.sections.map((s) => s.id)]);
  });

  it('groups by the first tag, sorted, then the untagged', () => {
    const groups = groupTasksBy([task('a', { tag: 'x, y' }), task('b'), task('c', { tag: 'a' })], 'tag', today, context);
    expect(groups.map((g) => g.key)).toEqual(['a', 'x', 'y', NO_TAG]);
    expect(ids(groups, 'x')).toEqual(['a']);
    expect(ids(groups, NO_TAG)).toEqual(['b']);
  });

  it('puts everything in one group without grouping', () => {
    expect(groupTasksBy([task('a'), task('b')], 'none', today, context)).toHaveLength(1);
  });

  it('sorts inside every group', () => {
    const groups = groupTasksBy([task('b', { priority: 'High' }), task('a', { priority: 'High' })], 'priority', today, context);
    expect(ids(sortTasksWithinGroups(groups, 'title'), 'high')).toEqual(['a', 'b']);
  });
});

describe('computeTaskDropUpdates', () => {
  it('changes the due date only when the group changes', () => {
    expect(computeTaskDropUpdates(task('a', { dueDate: '2026-10-01' }), 'today', 'date', today)).toEqual({ dueDate: TODAY });
    expect(computeTaskDropUpdates(task('a', { dueDate: TODAY }), 'today', 'date', today)).toBeNull();
    expect(computeTaskDropUpdates(task('a', { dueDate: TODAY }), 'notPlanned', 'date', today)).toEqual({ dueDate: undefined });
  });

  it('sets and clears the priority', () => {
    expect(computeTaskDropUpdates(task('a'), 'high', 'priority', today)).toEqual({ priority: 'High' });
    expect(computeTaskDropUpdates(task('a', { priority: 'High' }), 'none', 'priority', today)).toEqual({ priority: undefined });
    expect(computeTaskDropUpdates(task('a', { priority: 'High' }), 'high', 'priority', today)).toBeNull();
  });

  it('moves between lists and sections', () => {
    expect(computeTaskDropUpdates(task('a'), 'home', 'list', today)).toEqual({ list: 'home', sectionId: undefined });
    expect(computeTaskDropUpdates(task('a', { sectionId: 's1' }), NO_SECTION, 'section', today)).toEqual({ sectionId: undefined });
    expect(computeTaskDropUpdates(task('a', { sectionId: 's1' }), 's1', 'section', today)).toBeNull();
    expect(computeTaskDropUpdates(task('a'), 's2', 'section', today)).toEqual({ sectionId: 's2' });
  });

  it('sets the tag, and does nothing without grouping', () => {
    expect(computeTaskDropUpdates(task('a'), 'x', 'tag', today)).toEqual({ tag: 'x' });
    expect(computeTaskDropUpdates(task('a', { tag: 'x' }), NO_TAG, 'tag', today)).toEqual({ tag: undefined });
    expect(computeTaskDropUpdates(task('a'), 'all', 'none', today)).toBeNull();
  });
});

describe('preview', () => {
  const tasks = [task('a', { dueDate: '2026-10-01' }), task('b', { dueDate: '2026-10-20' }), task('c'), task('d', { completed: true, dueDate: '2026-10-02' })];

  it('counts open, overdue and done', () => {
    expect(taskListStats(tasks, TODAY)).toEqual({ open: 3, overdue: 1, done: 1 });
  });

  it('lists the next open tasks by date, undated last, up to the limit', () => {
    expect(nextTasks(tasks, 2).map((t) => t.id)).toEqual(['a', 'b']);
    expect(nextTasks(tasks, 5).map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('selectDueTasks', () => {
  it('lists the open tasks due today or before in live lists, the oldest due date first', () => {
    const tasks = [
      task('today-b', { dueDate: TODAY, order: 2 }),
      task('overdue', { dueDate: '2026-10-01' }),
      task('today-a', { dueDate: '2026-10-09T09:30:00Z', order: 1 }),
      task('later', { dueDate: '2026-10-20' }),
      task('undated'),
      task('done', { dueDate: TODAY, completed: true }),
      task('trashed-list', { dueDate: TODAY, list: 'gone' }),
    ];
    expect(selectDueTasks(tasks, new Set(['work']), TODAY).map((t) => t.id)).toEqual(['overdue', 'today-a', 'today-b']);
  });
});

describe('Upcoming day sections', () => {
  const context = { lists: [], sections: [], upcoming: true };

  it('has a group for every day to Sunday, empty or not, then next week, later and not planned', () => {
    // 2026-10-09 is a Friday: Saturday and Sunday, then the buckets.
    const groups = groupTasksBy([task('a', { dueDate: '2026-10-10' }), task('b', { dueDate: '2026-10-14' }), task('c', { dueDate: '2026-11-30' }), task('d')], 'date', today, context);
    expect(groups.map((g) => [g.key, g.label, g.tasks.length])).toEqual([
      ['overdue', 'Overdue', 0],
      ['today', 'Today', 0],
      ['day:2026-10-10', 'Tomorrow', 1],
      ['day:2026-10-11', 'Sunday', 0],
      ['nextWeek', 'Next week', 1],
      ['later', 'Later', 1],
      ['notPlanned', 'Not planned', 1],
    ]);
  });

  it('gives each day of next week a section when today is a Sunday, and no Next week bucket', () => {
    const sunday = dayjs('2026-10-11');
    const groups = groupTasksBy([task('a', { dueDate: '2026-10-18' }), task('b', { dueDate: '2026-10-19' })], 'date', sunday, context);
    expect(groups.map((g) => g.key)).toEqual(['overdue', 'today', ...['12', '13', '14', '15', '16', '17', '18'].map((d) => `day:2026-10-${d}`), 'later', 'notPlanned']);
    expect(groups.find((g) => g.key === 'day:2026-10-18')?.tasks).toHaveLength(1);
    expect(groups.find((g) => g.key === 'later')?.tasks).toHaveLength(1);
  });

  it('moves a task dropped on a day to that date, and leaves one that is there already', () => {
    expect(computeTaskDropUpdates(task('a', { dueDate: '2026-10-14' }), 'day:2026-10-10', 'date', today, true)).toEqual({ dueDate: '2026-10-10' });
    expect(computeTaskDropUpdates(task('a', { dueDate: '2026-10-10T08:00:00Z' }), 'day:2026-10-10', 'date', today, true)).toBeNull();
  });

  it('puts a task dropped on Next week on the Monday after the last day section', () => {
    expect(computeTaskDropUpdates(task('a', { dueDate: '2026-10-10' }), 'nextWeek', 'date', today, true)).toEqual({ dueDate: '2026-10-12' });
    // Already in the bucket (a Wednesday of next week): nothing changes.
    expect(computeTaskDropUpdates(task('a', { dueDate: '2026-10-14' }), 'nextWeek', 'date', today, true)).toBeNull();
  });
});

describe('sortTasks inside a day', () => {
  it('puts timed tasks in time order and timeless ones after, in either direction', () => {
    const day = '2026-10-10';
    const tasks = [task('none', { dueDate: day }), task('late', { dueDate: day, dueTime: 16 * 60 + 45 }), task('early', { dueDate: day, dueTime: 14 * 60 + 15 }), task('mid', { dueDate: day, dueTime: 15 * 60 + 15 })];
    expect(sortTasks(tasks, 'date').map((t) => t.id)).toEqual(['early', 'mid', 'late', 'none']);
    expect(sortTasks(tasks, 'date', 'desc').map((t) => t.id)).toEqual(['early', 'mid', 'late', 'none']);
  });

  it('puts no priority last in both directions and High first when ascending', () => {
    const tasks = [task('n'), task('l', { priority: 'Low' }), task('m', { priority: 'Medium' }), task('h', { priority: 'High' })];
    expect(sortTasks(tasks, 'priority').map((t) => t.id)).toEqual(['h', 'm', 'l', 'n']);
    expect(sortTasks(tasks, 'priority', 'desc').map((t) => t.id)).toEqual(['l', 'm', 'h', 'n']);
  });
});

describe('todayCounts', () => {
  it('splits Today into overdue, left and done, and its open total is the sidebar count', () => {
    const list = [
      task('a', { dueDate: '2026-10-01' }),
      task('b', { dueDate: TODAY }),
      task('c', { dueDate: TODAY }),
      task('d', { dueDate: '2026-12-31' }),
      task('e'),
      task('f', { completed: true, completedAt: `${TODAY}T08:00:00` }),
      task('g', { completed: true, completedAt: '2026-10-01T08:00:00', dueDate: TODAY }),
    ];
    const counts = todayCounts(list, TODAY);
    expect(counts).toEqual({ overdue: 1, left: 2, done: 1, open: 3 });
    expect(counts.open).toBe(countTasks(list, new Set(['work']), null, TODAY).today);
  });
});
