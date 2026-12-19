/**
 * @file taskKeys.test.ts
 * @description Tests the delete keys of the task views: Delete and Cmd/Ctrl+Backspace delete, plain Backspace does nothing, and Cmd/Ctrl with any other key is no task action.
 */
import { describe, expect, it } from 'vitest';
import { taskKeyAction } from './taskKeys';

describe('taskKeyAction delete keys', () => {
  it('deletes on Delete and on Cmd/Ctrl+Backspace only', () => {
    expect(taskKeyAction('Delete', false)).toBe('delete');
    expect(taskKeyAction('Backspace', false, true)).toBe('delete');
    expect(taskKeyAction('Backspace', false)).toBeNull();
    expect(taskKeyAction('x', false, true)).toBeNull();
  });
});
