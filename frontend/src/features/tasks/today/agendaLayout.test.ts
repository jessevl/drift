/**
 * @file agendaLayout.test.ts
 * @description Tests the agenda maths: the split into overdue, timed and anytime, the hour range, block placement with overlaps, the dashed slot's snapping and the new length from dragging the bottom edge.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { agendaRange, compactRange, FOLD_PX, todayLine, hourLines, RAIL_LANES, minutesToPx, overflowsOf, placeBlocks, PX_PER_HOUR, pxToMinutes, rangeHeight, resizedDuration, slotStart, spanText, splitDay, workLeftMinutes } from './agendaLayout';

const TODAY = '2026-10-19';
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, list: 'l', title: id, completed: false, dueDate: TODAY, ...extra });
const timed = (id: string, start: number, duration: number) => ({ task: task(id), start, duration });

describe('splitDay', () => {
  it('puts overdue open tasks in the banner, timed ones on the timeline and the rest in Anytime', () => {
    const split = splitDay(
      [
        task('late', { dueDate: '2026-10-15' }),
        task('late-done', { dueDate: '2026-10-15', completed: true }),
        task('call', { dueTime: 600, durationMinutes: 30 }),
        task('done-timed', { dueTime: 510, completed: true }),
        task('walk'),
        task('done-anytime', { completed: true }),
        task('tomorrow', { dueDate: '2026-10-20' }),
        task('no-date', { dueDate: undefined }),
      ],
      TODAY,
    );
    expect(split.overdue.map((t) => t.id)).toEqual(['late']);
    expect(split.timed.map((t) => [t.task.id, t.start, t.duration])).toEqual([
      ['done-timed', 510, 30],
      ['call', 600, 30],
    ]);
    expect(split.anytime.map((t) => t.id)).toEqual(['walk']);
  });

  it('breaks ties between tasks of equal position by title, whatever order they arrive in', () => {
    const a = task('1', { title: 'Walk' });
    const b = task('2', { title: 'Read' });
    expect(splitDay([a, b], TODAY).anytime.map((t) => t.title)).toEqual(['Read', 'Walk']);
    expect(splitDay([b, a], TODAY).anytime.map((t) => t.title)).toEqual(['Read', 'Walk']);
  });

  it('orders overdue by date and anytime by position', () => {
    const split = splitDay([task('b', { dueDate: '2026-10-17' }), task('a', { dueDate: '2026-10-12' }), task('y', { order: 2 }), task('x', { order: 1 })], TODAY);
    expect(split.overdue.map((t) => t.id)).toEqual(['a', 'b']);
    expect(split.anytime.map((t) => t.id)).toEqual(['x', 'y']);
  });
});

describe('a task that crosses midnight', () => {
  it('is clipped at the day end with a continues mark', () => {
    const split = splitDay([task('late', { dueTime: 23 * 60, durationMinutes: 120 })], TODAY);
    expect(split.timed.map((t) => [t.start, t.duration, t.crosses])).toEqual([[23 * 60, 60, 'next']]);
    expect(agendaRange(split.timed)).toEqual({ startHour: 8, endHour: 24 });
  });

  it('draws the clipped block inside the last hour line', () => {
    const range = { startHour: 8, endHour: 24 };
    const [block] = placeBlocks([{ task: task('late'), start: 23 * 60 + 30, duration: 30, crosses: 'next' }], range);
    expect(block ? block.top + block.height : 0).toBeLessThanOrEqual(rangeHeight(range));
  });

  it('shows the rest of a finished yesterday evening task at the top of the next day', () => {
    const split = splitDay([task('late', { dueDate: '2026-10-18', dueTime: 23 * 60, durationMinutes: 150, completed: true })], TODAY);
    expect(split.timed.map((t) => [t.start, t.duration, t.crosses])).toEqual([[0, 90, 'from']]);
    expect(split.overdue).toEqual([]);
    expect(agendaRange(split.timed).startHour).toBe(0);
  });

  it('shows an open one once, in Overdue, with no continuation block on Today', () => {
    const split = splitDay([task('late', { dueDate: '2026-10-18', dueTime: 23 * 60, durationMinutes: 150 })], TODAY);
    expect(split.overdue.map((t) => t.id)).toEqual(['late']);
    expect(split.timed).toEqual([]);
  });

  it('leaves a task that ends before midnight alone, and yesterday tasks that do not reach today', () => {
    expect(splitDay([task('a', { dueTime: 23 * 60, durationMinutes: 60 })], TODAY).timed[0]?.crosses).toBeUndefined();
    expect(splitDay([task('b', { dueDate: '2026-10-18', dueTime: 22 * 60, durationMinutes: 60 })], TODAY).timed).toEqual([]);
  });
});

describe('compactRange (the schedule rail)', () => {
  const day = [timed('gutters', 9 * 60 + 15, 30), timed('oven', 14 * 60, 60)];

  it('runs from the first task to the end of the last, and folds the whole empty hours between', () => {
    expect(compactRange(day, 14 * 60 + 30)).toEqual({ startHour: 9, endHour: 15, folds: [{ from: 10 * 60, to: 14 * 60 }] });
  });

  it('draws a fold FOLD_PX tall whatever its length, and maps pixels back across it', () => {
    const range = compactRange(day, 14 * 60 + 30);
    expect(minutesToPx(10 * 60, range)).toBe(PX_PER_HOUR);
    expect(minutesToPx(14 * 60, range)).toBe(PX_PER_HOUR + FOLD_PX);
    expect(rangeHeight(range)).toBe(2 * PX_PER_HOUR + FOLD_PX);
    expect(pxToMinutes(PX_PER_HOUR + FOLD_PX, range)).toBe(14 * 60);
    expect(pxToMinutes(PX_PER_HOUR + FOLD_PX / 2, range)).toBe(12 * 60);
    expect(pxToMinutes(PX_PER_HOUR + FOLD_PX + 32, range)).toBe(14 * 60 + 30);
  });

  it('draws no hour line inside a fold', () => {
    expect(hourLines(compactRange(day, 14 * 60 + 30))).toEqual([9, 10, 14, 15]);
  });

  it('keeps the hour of now open, and runs on to it in the evening', () => {
    expect(compactRange(day, 11 * 60 + 20).folds).toEqual([
      { from: 10 * 60, to: 11 * 60 },
      { from: 12 * 60, to: 14 * 60 },
    ]);
    expect(compactRange(day, 19 * 60 + 5)).toMatchObject({ endHour: 20, folds: [{ from: 10 * 60, to: 14 * 60 }, { from: 15 * 60, to: 19 * 60 }] });
  });

  it('keeps the default hours, unfolded, on a day with nothing timed', () => {
    expect(compactRange([], 9 * 60)).toEqual(agendaRange([], 9 * 60));
  });
});

describe('agendaRange', () => {
  it('shows 08:00 to 18:00 by default', () => {
    expect(agendaRange([])).toEqual({ startHour: 8, endHour: 18 });
    expect(agendaRange([timed('a', 600, 30)])).toEqual({ startHour: 8, endHour: 18 });
  });

  it('grows to hold early and late tasks', () => {
    expect(agendaRange([timed('a', 6 * 60 + 30, 30)])).toEqual({ startHour: 6, endHour: 18 });
    expect(agendaRange([timed('a', 19 * 60, 90)])).toEqual({ startHour: 8, endHour: 21 });
    expect(agendaRange([timed('a', 23 * 60 + 30, 120)])).toEqual({ startHour: 8, endHour: 24 });
    // The current time extends an early-ending timeline so the now line is drawn.
    expect(agendaRange([], 21 * 60 + 5)).toEqual({ startHour: 8, endHour: 22 });
    expect(agendaRange([], 12 * 60)).toEqual({ startHour: 8, endHour: 18 });
    expect(agendaRange([], 5 * 60)).toEqual({ startHour: 8, endHour: 18 });
  });

  it('draws one line per hour and 64 px per hour', () => {
    const range = { startHour: 8, endHour: 12 };
    expect(hourLines(range)).toEqual([8, 9, 10, 11, 12]);
    expect(rangeHeight(range)).toBe(4 * PX_PER_HOUR);
    expect(minutesToPx(10 * 60, range)).toBe(2 * PX_PER_HOUR);
    expect(pxToMinutes(2 * PX_PER_HOUR, range)).toBe(600);
  });
});

describe('slotStart', () => {
  const range = { startHour: 8, endHour: 14 };

  it('snaps the pointer to 15 minutes', () => {
    // 10:00 is at 128 px; 128 + 7 px is about 6.6 minutes later, which rounds to 10:00; 128 + 9 px is 8.4 minutes, 10:15.
    expect(slotStart(128 + 7, 0, range, 30)).toBe(600);
    expect(slotStart(128 + 9, 0, range, 30)).toBe(615);
  });

  it('follows where the task was grabbed', () => {
    expect(slotStart(128 + 20, 20, range, 30)).toBe(600);
  });

  it('drops a block grabbed by its middle on its own start when the pointer has not moved', () => {
    const range = { startHour: 8, endHour: 18 };
    for (const [start, duration] of [[600, 15], [600, 30], [615, 45], [630, 60], [8 * 60, 30], [17 * 60, 60]] as const) {
      const [block] = placeBlocks([timed('a', start, duration)], range);
      if (!block) throw new Error('no block');
      // The pointer sits half a block below the block's top; the grid starts at y 0 here.
      const grab = block.height / 2;
      expect(slotStart(block.top + grab, grab, range, duration)).toBe(start);
    }
  });

  it('never lands off a slot edge: every pixel gives a 15-minute start that rises one slot at a time and keeps the task inside the day', () => {
    let previous = -Infinity;
    for (let y = 0; y <= 6 * PX_PER_HOUR; y += 0.5) {
      const start = slotStart(y, 0, range, 30);
      expect(start % 15).toBe(0);
      expect(start + 30).toBeLessThanOrEqual(14 * 60);
      expect(start - previous === 0 || start - previous === 15 || previous === -Infinity).toBe(true);
      previous = start;
    }
  });

  it('stays inside the visible hours with the whole task', () => {
    expect(slotStart(-50, 0, range, 30)).toBe(8 * 60);
    expect(slotStart(5000, 0, range, 60)).toBe(13 * 60);
  });
});

describe('resizedDuration', () => {
  const range = { startHour: 8, endHour: 14 };

  it('snaps the new bottom edge and never goes below 15 minutes', () => {
    // A 30-minute task at 10:00 whose bottom edge is dragged 32 px (30 minutes) down.
    expect(resizedDuration(600, 30, 32, range)).toBe(60);
    expect(resizedDuration(600, 30, 32 + 4, range)).toBe(60);
    expect(resizedDuration(600, 30, 32 + 8, range)).toBe(75);
    expect(resizedDuration(600, 30, -500, range)).toBe(15);
    expect(resizedDuration(600, 30, 0, range)).toBe(30);
  });

  it('stops at the end of the timeline', () => {
    expect(resizedDuration(13 * 60, 30, 5000, range)).toBe(60);
  });
});

describe('placeBlocks', () => {
  const range = { startHour: 8, endHour: 14 };

  it('puts a block at its time with the height of its length', () => {
    const [block] = placeBlocks([timed('a', 12 * 60, 90)], range);
    expect(block).toMatchObject({ top: 4 * PX_PER_HOUR, height: 96, column: 0, columns: 1 });
  });

  it('never draws a block shorter than one line of title, and a 30-minute block ends where its times say', () => {
    const [short] = placeBlocks([timed('a', 600, 15)], range);
    expect(short?.height).toBe(32);
    const [half] = placeBlocks([timed('a', 600, 30)], range);
    expect(half?.height).toBe(30 * (PX_PER_HOUR / 60));
  });

  it('puts a block that starts when a short one ends under it, not beside it', () => {
    const blocks = placeBlocks([timed('a', 9 * 60 + 15, 30), timed('b', 10 * 60, 30)], range);
    expect(blocks.map((b) => [b.column, b.columns])).toEqual([[0, 1], [0, 1]]);
    const [first] = blocks;
    expect((first?.top ?? 0) + (first?.height ?? 0)).toBeLessThanOrEqual(blocks[1]?.top ?? 0);
  });

  it('lets blocks that overlap on screen share the width', () => {
    const blocks = placeBlocks([timed('a', 600, 60), timed('b', 630, 30), timed('c', 720, 30)], range);
    const byId = Object.fromEntries(blocks.map((b) => [b.task.id, b]));
    expect([byId.a?.column, byId.a?.columns]).toEqual([0, 2]);
    expect([byId.b?.column, byId.b?.columns]).toEqual([1, 2]);
    expect([byId.c?.column, byId.c?.columns]).toEqual([0, 1]);
  });

  it('treats two short blocks 15 minutes apart as overlapping, because of the minimum height, and 30 apart as not', () => {
    expect(placeBlocks([timed('a', 600, 15), timed('b', 615, 15)], range).map((b) => b.columns)).toEqual([2, 2]);
    expect(placeBlocks([timed('a', 600, 15), timed('b', 630, 15)], range).map((b) => b.columns)).toEqual([1, 1]);
  });
});

describe('workLeftMinutes and spanText', () => {
  it('adds the lengths of the open tasks of today', () => {
    expect(workLeftMinutes([task('a', { durationMinutes: 30 }), task('b', { durationMinutes: 70 }), task('c'), task('d', { completed: true, durationMinutes: 99 }), task('e', { dueDate: '2026-10-20', durationMinutes: 50 })], TODAY)).toBe(100);
  });

  it('writes a span', () => {
    const pad = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
    expect(spanText(600, 30, pad)).toBe('10:00 to 10:30');
  });
});

describe('todayLine', () => {
  it('says what is left and the work in it', () => {
    expect(todayLine(28, 6, 480)).toBe('28 to go · about 8h of work');
    expect(todayLine(3, 0, 0)).toBe('3 to go');
  });

  it('says all done once the day is ticked, and nothing on an empty day', () => {
    expect(todayLine(0, 5, 0)).toBe('All done');
    expect(todayLine(0, 0, 0)).toBe('');
  });
});

describe('placeBlocks with a lane limit', () => {
  const range = { startHour: 8, endHour: 18 };
  const busy = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => timed(id, 14 * 60, 90));

  it('keeps RAIL_LANES - 1 lanes of blocks and puts the rest behind one +N in the last lane', () => {
    const placed = placeBlocks(busy, range, RAIL_LANES);
    expect(placed.filter((b) => !b.hidden)).toHaveLength(RAIL_LANES - 1);
    expect(placed.every((b) => b.columns === RAIL_LANES)).toBe(true);
    const [overflow] = overflowsOf(placed);
    expect(overflowsOf(placed)).toHaveLength(1);
    expect(overflow?.blocks).toHaveLength(7 - (RAIL_LANES - 1));
    expect(overflow?.column).toBe(RAIL_LANES - 1);
    expect(overflow?.top).toBe(minutesToPx(14 * 60, range));
  });

  it('does not touch a stretch that fits, and without a limit nothing is hidden', () => {
    const fits = busy.slice(0, RAIL_LANES);
    expect(placeBlocks(fits, range, RAIL_LANES).some((b) => b.hidden)).toBe(false);
    expect(placeBlocks(busy, range).some((b) => b.hidden)).toBe(false);
  });

  it('keeps separate stretches apart', () => {
    const placed = placeBlocks([...busy, timed('late', 17 * 60, 30)], range, RAIL_LANES);
    expect(overflowsOf(placed)).toHaveLength(1);
    expect(placed.find((b) => b.task.id === 'late')).toMatchObject({ columns: 1, column: 0 });
  });
});
