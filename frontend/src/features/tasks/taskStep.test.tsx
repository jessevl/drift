/**
 * @file taskStep.test.ts
 * @description Previous and Next task: the neighbours of the open task among the rows on screen.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { stepId, visibleTaskIds } from './taskStep';

describe('stepId', () => {
  const ids = ['a', 'b', 'c'];
  it('steps to the neighbours', () => {
    expect(stepId(ids, 'b', 1)).toBe('c');
    expect(stepId(ids, 'b', -1)).toBe('a');
  });
  it('is null at the ends and for a task that is not on screen', () => {
    expect(stepId(ids, 'a', -1)).toBeNull();
    expect(stepId(ids, 'c', 1)).toBeNull();
    expect(stepId(ids, 'x', 1)).toBeNull();
  });
});

describe('visibleTaskIds', () => {
  it('reads the rows of the key regions in drawn order', () => {
    document.body.innerHTML = '<div data-task-keys><ul><li data-task-id="t1"></li><li data-task-id="t2"></li></ul></div><li data-task-id="outside"></li>';
    expect(visibleTaskIds()).toEqual(['t1', 't2']);
  });
});
