/**
 * @file findTasks.ts
 * @description Finding a task by words in the Tasks views: every word typed must be in the task's title, description, tags or subtasks (any case), in any order. Pure, so the rule is tested.
 * Used by: the task collection and the Today agenda.
 */
import type { Task } from './types';

/** The lower-case words of a query. */
export function findWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

export function matchesFind(task: Pick<Task, 'title' | 'description' | 'tag' | 'subtasks'>, words: readonly string[]): boolean {
  if (words.length === 0) return true;
  const text = [task.title, task.description ?? '', task.tag ?? '', ...(task.subtasks ?? []).map((s) => s.title)].join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}

/** The tasks that match the query, keeping their order (all of them for an empty query). */
export function findTasks<T extends Pick<Task, 'title' | 'description' | 'tag' | 'subtasks'>>(tasks: readonly T[], query: string): readonly T[] {
  const words = findWords(query);
  return words.length === 0 ? tasks : tasks.filter((task) => matchesFind(task, words));
}
