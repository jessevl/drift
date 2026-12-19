/**
 * @file versionWords.ts
 * @description Words for a page version in a sentence: its exact time ("12 Oct, 14:02") and how a restore names the version it went back to. Shared by the page history UI and the activity text.
 * Used by: features/pages/versions, activityText.
 */
import { parseTime } from '@/lib/format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** The time for a sentence: "12 Oct, 14:02" (always with the date, as the overlay and the banner name an exact version). */
export function versionStamp(iso: string): string {
  const at = new Date(parseTime(iso));
  if (Number.isNaN(at.getTime())) return '';
  return `${at.getDate()} ${MONTHS[at.getMonth()] ?? ''}, ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** A version that is a time (not a label) reads as a date: "the version from 12 Oct, 14:02"; a label reads as “Before review”. */
export function describeRestoredVersion(version: string): string {
  if (version === '') return 'an earlier version';
  if (/^\d{4}-\d{2}-\d{2}[ T]/.test(version) && !Number.isNaN(parseTime(version))) return `the version from ${versionStamp(version)}`;
  return `“${version}”`;
}
