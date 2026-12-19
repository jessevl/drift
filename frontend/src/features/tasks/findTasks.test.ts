/**
 * @file findTasks.test.ts
 * @description Finding tasks by words: all words, any order, any case, in the title, description, tags and subtasks.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { findTasks } from './findTasks';

const tasks = [
  { title: 'Buy oat milk', tag: 'groceries' },
  { title: 'Book dentist', description: 'Ask about the Invisalign offer' },
  { title: 'Plan trip', subtasks: [{ id: 's', title: 'Find a hotel', completed: false }] },
];

describe('findTasks', () => {
  it('returns everything for an empty query', () => {
    expect(findTasks(tasks, '  ')).toHaveLength(3);
  });
  it('needs every word, in any order and case', () => {
    expect(findTasks(tasks, 'MILK oat').map((t) => t.title)).toEqual(['Buy oat milk']);
    expect(findTasks(tasks, 'milk dentist')).toHaveLength(0);
  });
  it('looks in tags, descriptions and subtasks', () => {
    expect(findTasks(tasks, 'groceries')).toHaveLength(1);
    expect(findTasks(tasks, 'invisalign')[0]?.title).toBe('Book dentist');
    expect(findTasks(tasks, 'hotel')[0]?.title).toBe('Plan trip');
  });
});
