/**
 * @file groupDefaults.ts
 * @description What a new task starts with when it is added to a group (the + on a header): a date group gives its date, a priority group its priority, a list group its list, a section its section, a tag its tag.
 * Based on planneer@a73f6b2:frontend/src/views/TasksView.tsx (handleAddTaskToGroup)
 *
 * Used by: the list, table and board modes.
 */
import type { Dayjs } from 'dayjs';
import { dateGroupToDate, type DateGroupKey } from '@/lib/dateGroups';
import { NO_SECTION, NO_TAG } from '@/stores/selectors/tasks';
import type { CreateDefaults } from '@/stores/taskUiStore';
import type { GroupBy } from './viewConfig';

export function groupCreateDefaults(groupKey: string, groupBy: GroupBy, today: Dayjs, upcoming = false): CreateDefaults {
  switch (groupBy) {
    case 'date': {
      const dueDate = dateGroupToDate(groupKey as DateGroupKey, today, upcoming);
      return dueDate ? { dueDate } : {};
    }
    case 'priority':
      return groupKey === 'high' ? { priority: 'High' } : groupKey === 'medium' ? { priority: 'Medium' } : groupKey === 'low' ? { priority: 'Low' } : {};
    case 'list':
      return { list: groupKey };
    case 'section':
      return groupKey === NO_SECTION ? {} : { sectionId: groupKey };
    case 'tag':
      return groupKey === NO_TAG ? {} : { tag: groupKey };
    case 'none':
      return {};
  }
}
