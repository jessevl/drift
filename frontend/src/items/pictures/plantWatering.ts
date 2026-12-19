/**
 * @file plantWatering.ts
 * @description When the plant on Home's wall was last watered, kept on this device, and how thirsty that makes it: fresh for two days, drooping from the third, at its thirstiest by the sixth. A device that has never seen the plant starts it freshly watered. Storage can be blocked, so reading falls back to today and writing is best effort.
 *
 * Used by: the home desk's canvas.
 */
import dayjs from 'dayjs';

const KEY = 'drift-plant-watered';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The days after watering when it starts to droop, and when it is as thirsty as it gets.
const DROOPS_AFTER = 2;
const THIRSTIEST = 6;

/** 0 (fresh) to 1 (as thirsty as it gets) for the day it was watered and today, both `YYYY-MM-DD`. */
export function thirstOf(wateredOn: string, today: string): number {
  const days = dayjs(today).diff(dayjs(wateredOn), 'day');
  return Math.max(0, Math.min(1, (days - DROOPS_AFTER) / (THIRSTIEST - DROOPS_AFTER)));
}

export function writeWateredOn(day: string): void {
  try {
    localStorage.setItem(KEY, day);
  } catch {
    // Blocked storage: the plant is watered for this visit only.
  }
}

/** The day the plant was last watered on this device; the first time, today (and that is kept). */
export function readWateredOn(today: string): string {
  try {
    const day = localStorage.getItem(KEY);
    if (day && DAY.test(day)) return day;
  } catch {
    return today;
  }
  writeWateredOn(today);
  return today;
}
