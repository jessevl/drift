/**
 * @file agendaLayout.ts
 * @description The maths of the Today agenda: which tasks are timed, which are "anytime" and which are overdue; the hour range of the schedule rail (from the first task to the last, whole empty hours folded into a short "free" band, `compactRange`), and the mapping between minutes and pixels across those folds; where a timed task is drawn (top, height, and a column when blocks overlap); where a dragged task lands (pointer position to a start time snapped to 15 minutes); and the new length when the bottom edge is dragged. Pure, so the rules are tested.
 *
 * One hour is 64 px. A block never draws shorter than `MIN_BLOCK_PX` (a 30-minute task is drawn exactly its length, in one line; only shorter ones are stretched to it, 15-minute ones to 30); overlap is
 * decided on what is drawn, not on the raw length, so two short tasks 30 minutes apart sit side by side instead of on top of each other.
 * Used by: the Agenda view and its timeline.
 */
import type { Task } from '../types';
import { DAY_MINUTES, DEFAULT_DURATION, formatDuration, SNAP_MINUTES, snapMinutes } from '@/lib/taskTime';

export const PX_PER_HOUR = 64;
export const PX_PER_MINUTE = PX_PER_HOUR / 60;
/** The shortest a block is drawn: room for a title and a meta line. */
export const MIN_BLOCK_PX = 32;
/** Under this height a block is one line (title and times), so a 30-minute task draws exactly its own length and ends where its times say. */
export const COMPACT_BLOCK_PX = 48;
/** The least a block clipped at the day's end is drawn: room for its title. */
const MIN_CLIPPED_PX = 24;
const MIN_BLOCK_MINUTES = Math.ceil(MIN_BLOCK_PX / PX_PER_MINUTE);

/** The hours the timeline shows when nothing sits outside them. */
const DEFAULT_START_HOUR = 8;
const DEFAULT_END_HOUR = 18;

export interface AgendaRange {
  /** The first hour line (0 to 23). */
  startHour: number;
  /** The last hour line (1 to 24): the timeline ends there. */
  endHour: number;
  /** Whole empty hours drawn as one short "free" band (`FOLD_PX` tall) instead of 64 px an hour, in minutes after midnight. */
  folds?: readonly Fold[];
}

export interface Fold {
  from: number;
  to: number;
}

/** The height of a folded stretch of empty hours. */
export const FOLD_PX = 28;

/** A task with a time of day, and the length it is drawn at. */
export interface TimedTask {
  task: Task;
  start: number;
  duration: number;
  /** The task runs past midnight: `next` is the part up to the day's end (drawn clipped, with a "continues" mark), `from` the remainder of yesterday's task at the top of this day. */
  crosses?: 'next' | 'from';
}

export interface DaySplit {
  /** Tasks due before today and still open. */
  overdue: Task[];
  /** Tasks with a time of day, by start (done ones included: they stay on the timeline, faded). */
  timed: TimedTask[];
  /** Open tasks due today with no time of day. */
  anytime: Task[];
}

const dayOf = (due: string | undefined): string => (due ?? '').slice(0, 10);

/** The day before `iso` ("2026-10-19" to "2026-10-18"). */
function dayBefore(iso: string): string {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}
/** Tasks that share an `order` (new ones all start at 0) fall back to title and id, so a day never shuffles between loads. */
const byOrder = (a: Task, b: Task): number => (a.order ?? 0) - (b.order ?? 0) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

/** Splits the tasks of Today into the three places the agenda shows them. */
export function splitDay(tasks: readonly Task[], todayISO: string): DaySplit {
  const overdue: Task[] = [];
  const timed: TimedTask[] = [];
  const anytime: Task[] = [];
  const yesterday = dayBefore(todayISO);
  for (const task of tasks) {
    const due = dayOf(task.dueDate);
    if (due === '') continue;
    if (due < todayISO) {
      if (!task.completed) overdue.push(task);
      // A task of last night that runs past midnight and was finished shows its remainder at the top of today, faded. An open one is overdue and shows once, in the Overdue strip.
      else if (due === yesterday && task.dueTime !== undefined) {
        const rest = task.dueTime + (task.durationMinutes ?? DEFAULT_DURATION) - DAY_MINUTES;
        if (rest > 0) timed.push({ task, start: 0, duration: rest, crosses: 'from' });
      }
    } else if (due === todayISO) {
      if (task.dueTime !== undefined) {
        const duration = task.durationMinutes ?? DEFAULT_DURATION;
        // The block ends at the day's end instead of stretching the timeline past it.
        if (task.dueTime + duration > DAY_MINUTES) timed.push({ task, start: task.dueTime, duration: DAY_MINUTES - task.dueTime, crosses: 'next' });
        else timed.push({ task, start: task.dueTime, duration });
      } else if (!task.completed) anytime.push(task);
    }
  }
  overdue.sort((a, b) => dayOf(a.dueDate).localeCompare(dayOf(b.dueDate)) || byOrder(a, b));
  timed.sort((a, b) => a.start - b.start || byOrder(a.task, b.task));
  anytime.sort(byOrder);
  return { overdue, timed, anytime };
}

/**
 * The hour lines to draw: 08:00 to 18:00 unless a task sits outside them (then one hour of room around it). With
 * `nowMinute` (the current time, on today's agenda), a timeline that ended before the evening runs on to the current hour so the now line is always drawn.
 */
export function agendaRange(timed: readonly TimedTask[], nowMinute?: number): AgendaRange {
  let startHour = DEFAULT_START_HOUR;
  let endHour = DEFAULT_END_HOUR;
  for (const { start, duration } of timed) {
    startHour = Math.min(startHour, Math.floor(start / 60));
    endHour = Math.max(endHour, Math.ceil((start + Math.max(duration, MIN_BLOCK_MINUTES)) / 60));
  }
  if (nowMinute !== undefined && nowMinute >= startHour * 60) endHour = Math.max(endHour, Math.floor(nowMinute / 60) + 1);
  return { startHour: Math.max(0, startHour), endHour: Math.min(24, Math.max(endHour, startHour + 1)) };
}

/**
 * The schedule rail's hours: from the first task's hour to the end of the last one (or now, when later), with no
 * default 08:00 to 18:00 padding, and every run of whole empty hours folded into a "free" band. An empty day keeps the default hours.
 */
export function compactRange(timed: readonly TimedTask[], nowMinute: number): AgendaRange {
  if (timed.length === 0) return agendaRange(timed, nowMinute);
  let startHour = 24;
  let endHour = 0;
  for (const { start, duration } of timed) {
    startHour = Math.min(startHour, Math.floor(start / 60));
    endHour = Math.max(endHour, Math.ceil((start + Math.max(duration, MIN_BLOCK_MINUTES)) / 60));
  }
  if (nowMinute >= startHour * 60) endHour = Math.max(endHour, Math.floor(nowMinute / 60) + 1);
  startHour = Math.max(0, startHour);
  endHour = Math.min(24, Math.max(endHour, startHour + 1));
  const busy = (hour: number) =>
    (nowMinute >= hour * 60 && nowMinute < (hour + 1) * 60) || timed.some(({ start, duration }) => start < (hour + 1) * 60 && start + Math.max(duration, MIN_BLOCK_MINUTES) > hour * 60);
  const folds: Fold[] = [];
  for (let hour = startHour; hour < endHour; hour += 1) {
    if (busy(hour)) continue;
    const last = folds[folds.length - 1];
    if (last && last.to === hour * 60) last.to += 60;
    else folds.push({ from: hour * 60, to: (hour + 1) * 60 });
  }
  return { startHour, endHour, folds };
}

const foldsOf = (range: AgendaRange): readonly Fold[] => range.folds ?? [];

/** The hour lines, for the gutter: none inside a folded stretch. */
export function hourLines(range: AgendaRange): number[] {
  return Array.from({ length: range.endHour - range.startHour + 1 }, (_, i) => range.startHour + i).filter((hour) => !foldsOf(range).some((fold) => hour * 60 > fold.from && hour * 60 < fold.to));
}

export function rangeHeight(range: AgendaRange): number {
  return minutesToPx(range.endHour * 60, range);
}

/** Minutes after midnight to a y position inside the timeline; a folded stretch is `FOLD_PX` tall whatever its length. */
export function minutesToPx(minutes: number, range: AgendaRange): number {
  let px = (minutes - range.startHour * 60) * PX_PER_MINUTE;
  for (const fold of foldsOf(range)) {
    if (minutes <= fold.from) break;
    const inside = Math.min(minutes, fold.to) - fold.from;
    px -= inside * PX_PER_MINUTE - (inside / (fold.to - fold.from)) * FOLD_PX;
  }
  return px;
}

/** A y position inside the timeline to minutes after midnight (not snapped). */
export function pxToMinutes(px: number, range: AgendaRange): number {
  let minute = range.startHour * 60;
  let y = 0;
  for (const fold of foldsOf(range)) {
    const top = y + (fold.from - minute) * PX_PER_MINUTE;
    if (px <= top) break;
    if (px <= top + FOLD_PX) return fold.from + ((px - top) / FOLD_PX) * (fold.to - fold.from);
    y = top + FOLD_PX;
    minute = fold.to;
  }
  return minute + (px - y) / PX_PER_MINUTE;
}

/**
 * Where a dragged task would start: the pointer's y (inside the timeline) minus where the task was grabbed, snapped to
 * 15 minutes and kept inside the visible hours, so the dashed slot is always something the drop can honour.
 */
export function slotStart(pointerY: number, grabOffsetPx: number, range: AgendaRange, duration: number): number {
  const raw = snapMinutes(pxToMinutes(pointerY - grabOffsetPx, range));
  const first = range.startHour * 60;
  const last = Math.max(first, range.endHour * 60 - Math.max(duration, SNAP_MINUTES));
  return Math.max(first, Math.min(raw, last));
}

/**
 * The length after the bottom edge is dragged `deltaPx` down from where it was grabbed: snapped, at least 15 minutes, no
 * further than the end of the timeline. Going by the distance moved (not by the pointer's position) keeps a short block, which is
 * drawn taller than its length, from jumping when it is picked up.
 */
export function resizedDuration(start: number, startDuration: number, deltaPx: number, range: AgendaRange): number {
  const wanted = snapMinutes(startDuration + deltaPx / PX_PER_MINUTE);
  const room = range.endHour * 60 - start;
  return Math.max(SNAP_MINUTES, Math.min(wanted, room, DAY_MINUTES - start));
}

export interface PlacedBlock extends TimedTask {
  top: number;
  height: number;
  /** Which of `columns` side-by-side lanes the block sits in. */
  column: number;
  columns: number;
  /** Drawn in a "+N" overflow instead of a lane of its own (see `maxLanes` of `placeBlocks`). */
  hidden?: boolean;
  /** The group of blocks that overlap on screen. */
  cluster: number;
}

/** The most side-by-side lanes a busy stretch of the schedule rail is drawn in: a stretch busier than that keeps one lane of blocks and the rest go behind a "+N" in the second. */
export const RAIL_LANES = 2;

/** The blocks of a cluster that did not get a lane, with where their "+N" button sits. */
export interface Overflow {
  cluster: number;
  top: number;
  column: number;
  columns: number;
  blocks: PlacedBlock[];
}

/** The "+N" buttons of the blocks `placeBlocks` hid: one per busy stretch, at the top of its first hidden block, in the last lane. */
export function overflowsOf(placed: readonly PlacedBlock[]): Overflow[] {
  const byCluster = new Map<number, Overflow>();
  for (const block of placed) {
    if (!block.hidden) continue;
    const found = byCluster.get(block.cluster);
    if (found) found.blocks.push(block);
    else byCluster.set(block.cluster, { cluster: block.cluster, top: block.top, column: block.columns - 1, columns: block.columns, blocks: [block] });
  }
  return [...byCluster.values()];
}

/**
 * Positions the timed tasks; blocks that overlap on screen share the width. With `maxLanes`, a stretch busier than that
 * keeps `maxLanes - 1` lanes of real blocks and the rest are `hidden` behind one "+N" in the last lane, so no block gets too narrow to read.
 */
export function placeBlocks(timed: readonly TimedTask[], range: AgendaRange, maxLanes = Infinity): PlacedBlock[] {
  const visualEnd = (t: TimedTask) => t.start + Math.max(t.duration, MIN_BLOCK_MINUTES);
  const sorted = [...timed].sort((a, b) => a.start - b.start);
  const out: PlacedBlock[] = [];
  let cluster: PlacedBlock[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];

  let clusterId = 0;
  const flush = () => {
    const columns = Math.min(laneEnds.length, maxLanes);
    for (const block of cluster) {
      block.columns = columns;
      block.cluster = clusterId;
      if (laneEnds.length > maxLanes && block.column >= maxLanes - 1) block.hidden = true;
    }
    clusterId += 1;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
    clusterEnd = -1;
  };

  for (const t of sorted) {
    if (t.start >= clusterEnd && cluster.length > 0) flush();
    let lane = laneEnds.findIndex((end) => end <= t.start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = visualEnd(t);
    clusterEnd = Math.max(clusterEnd, visualEnd(t));
    const top = minutesToPx(t.start, range);
    // A block that is clipped at midnight never draws past the last hour line.
    const room = t.crosses === 'next' ? Math.max(rangeHeight(range) - top, MIN_CLIPPED_PX) : Infinity;
    cluster.push({ ...t, top, height: Math.min(Math.max(t.duration * PX_PER_MINUTE, MIN_BLOCK_PX), room), column: lane, columns: 1, cluster: 0 });
  }
  flush();
  return out;
}

/** Open work still planned for today, in minutes, from the lengths tasks carry. Tasks without a length count as nothing. */
export function workLeftMinutes(tasks: readonly Task[], todayISO: string): number {
  let total = 0;
  for (const task of tasks) {
    if (!task.completed && dayOf(task.dueDate) === todayISO) total += task.durationMinutes ?? 0;
  }
  return total;
}

/** A task's time as the agenda writes it: "10:00 to 10:30". */
export function spanText(start: number, duration: number, format: (minutes: number) => string): string {
  return `${format(start)} to ${format(Math.min(start + duration, DAY_MINUTES))}`;
}

/** The line under Today's date: "28 to go · about 8h of work", "28 to go" when no task has a length, "All done" once the day's tasks are ticked, nothing on an empty day. Overdue tasks are not counted: they have their own row. */
export function todayLine(left: number, done: number, workLeft: number): string {
  if (left === 0) return done > 0 ? 'All done' : '';
  return workLeft > 0 ? `${left} to go · about ${formatDuration(workLeft)} of work` : `${left} to go`;
}
