/**
 * @file groupNames.ts
 * @description What a group of the task list already says about every task in it, so its rows leave it out: a day group (Today, Tomorrow, a day of Upcoming) names the day, so the rows show only their time; a list group names the list. Pure, so it is tested.
 * Used by: TaskList.
 */
import { dayOfGroupKey } from '@/lib/dateGroups';
import type { GroupBy } from './viewConfig';

export function groupNames(groupBy: GroupBy, groupKey: string): { day: boolean; list: boolean } {
  return {
    day: groupBy === 'date' && (groupKey === 'today' || groupKey === 'tomorrow' || dayOfGroupKey(groupKey) !== null),
    list: groupBy === 'list',
  };
}
