/**
 * @file deskModel.test.ts
 * @description Tests what Home's desk shows of the day: open tasks due today and overdue ones in live lists, tasks done today, the journal and its streak, the laptop's work from the last item, and the parcel and sync state passed through.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { homeDeskModel } from './deskModel';

const today = '2026-10-31';
const base = { lists: new Set(['l']), today, journalDays: new Set<string>(), suggestions: null, news: false, sync: 'synced' as const };

describe('homeDeskModel', () => {
  it('counts the open tasks due today and the overdue ones, and the tasks done today, in live lists only', () => {
    const tasks = [
      { completed: false, dueDate: today, list: 'l' },
      { completed: false, dueDate: `${today}T09:00:00Z`, list: 'l' },
      { completed: false, dueDate: '2026-10-20', list: 'l' },
      { completed: false, dueDate: '2026-11-02', list: 'l' },
      { completed: false, dueDate: today, list: 'gone' },
      { completed: true, completedAt: '2026-10-31T10:00:00', dueDate: today, list: 'l' },
      { completed: true, completedAt: '2026-10-29T10:00:00', dueDate: today, list: 'l' },
    ];
    const model = homeDeskModel({ ...base, tasks });
    expect([model.due, model.overdue, model.done]).toEqual([2, 1, 1]);
  });

  it('opens the journal on a day with an entry and counts the streak', () => {
    const model = homeDeskModel({ ...base, tasks: [], journalDays: new Set(['2026-10-30', today]) });
    expect(model.journal).toBe(true);
    expect(model.streak).toBe(2);
  });

  it('shows the last item’s section on the laptop: a photo is Photos, a page Pages', () => {
    const at = { reason: 'edited_by' as const, at: '', actor: '', actorName: '', count: 0 };
    expect(homeDeskModel({ ...base, tasks: [], suggestions: [{ ...at, item: makeItem({ id: 'p', type: 'file', mime: 'image/jpeg' }) }] }).work).toBe('photos');
    expect(homeDeskModel({ ...base, tasks: [], suggestions: [{ ...at, item: makeItem({ id: 'g', type: 'page' }) }] }).work).toBe('pages');
    expect(homeDeskModel({ ...base, tasks: [], news: true, sync: 'syncing' })).toMatchObject({ work: null, news: true, sync: 'syncing' });
  });
});
