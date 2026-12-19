/**
 * @file types.test.ts
 * @description Tests reading a task record's `linkedItems` (links to any item type and to tasks are kept; unknown types and malformed entries are dropped) and its time of day and length.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { recordUpdates, taskFromRecord } from './types';

const record = (linkedItems: unknown): TaskRecord => ({ id: 't', workspace: 'w', list: 'l', title: 'T', linkedItems }) as TaskRecord;

describe('taskFromRecord row links', () => {
  it('keeps the record a task was made from with its base', () => {
    expect(taskFromRecord(record([{ type: 'row', id: 'r1', base: 'b1', title: 'Launch › Venue' }])).linkedItems).toEqual([{ type: 'row', id: 'r1', base: 'b1', title: 'Launch › Venue' }]);
  });
});

describe('taskFromRecord linkedItems', () => {
  it('keeps links to pages, files, folders, whiteboards and tasks', () => {
    const links = [
      { type: 'page', id: 'a', title: 'A' },
      { type: 'file', id: 'b', title: 'B.pdf' },
      { type: 'folder', id: 'c', title: 'C' },
      { type: 'whiteboard', id: 'd', title: 'D' },
      { type: 'task', id: 'e', title: 'E' },
    ];
    expect(taskFromRecord(record(links)).linkedItems).toEqual(links);
  });

  it('drops unknown types and malformed entries', () => {
    expect(taskFromRecord(record([{ type: 'note', id: 'a' }, { type: 'page' }, 'x'])).linkedItems).toBeUndefined();
    expect(taskFromRecord(record([{ type: 'page', id: 'a' }])).linkedItems).toEqual([{ type: 'page', id: 'a', title: '' }]);
  });
});

describe('task times', () => {
  const timed = (fields: Record<string, unknown>): TaskRecord => ({ id: 't', workspace: 'w', list: 'l', title: 'T', ...fields }) as TaskRecord;

  it('reads a time of day and a length, midnight included', () => {
    expect(taskFromRecord(timed({ dueDate: '2026-10-19', dueTime: 600, durationMinutes: 30 }))).toMatchObject({ dueTime: 600, durationMinutes: 30 });
    expect(taskFromRecord(timed({ dueDate: '2026-10-19', dueTime: 0 })).dueTime).toBe(0);
  });

  it('treats null, out-of-range values and a time without a day as untimed', () => {
    expect(taskFromRecord(timed({ dueDate: '2026-10-19', dueTime: null, durationMinutes: 0 }))).not.toHaveProperty('dueTime');
    expect(taskFromRecord(timed({ dueDate: '2026-10-19', dueTime: 1440 }))).not.toHaveProperty('dueTime');
    expect(taskFromRecord(timed({ dueTime: 600 }))).not.toHaveProperty('dueTime');
    expect(taskFromRecord(timed({ durationMinutes: 0 }))).not.toHaveProperty('durationMinutes');
  });

  it('sends a cleared time as null and a cleared length as 0', () => {
    expect(recordUpdates({ dueTime: undefined, durationMinutes: undefined })).toEqual({ dueTime: null, durationMinutes: 0 });
    expect(recordUpdates({ dueTime: 615, durationMinutes: 45 })).toEqual({ dueTime: 615, durationMinutes: 45 });
  });
});
