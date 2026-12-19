/**
 * @file homeText.ts
 * @description The words on Home: the greeting for the time of day, the first name to greet, and the quiet line under a "Jump back in" tile that gives its reason ("You · 09:42", "Mila · 3 days ago", "Mila added · Monday", "Due today · 2 tasks").
 * Based on docs/api/home.md (the suggestion reasons)
 *
 * Pure, so the wording can be tested with a fixed clock.
 * Used by: the Home screen, its tiles and activity list.
 */
import dayjs from 'dayjs';
import type { Suggestion } from '@/api/homeApi';
import { parseTime, relativeTime } from '@/lib/format';

/** "Good morning" until noon, "Good afternoon" until six, "Good evening" after. */
export function greetingFor(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** The name to greet: the first word of the profile name, else the start of the email address. */
export function firstNameOf(user: { name: string; email: string } | null): string {
  if (!user) return '';
  const first = user.name.trim().split(/\s+/)[0];
  return first || user.email.split('@')[0] || '';
}

/** A time the way Home shows it: the clock time for today ("09:42"), otherwise relative ("Yesterday", "3 days ago"). */
export function whenLabel(value: string, now: number = Date.now()): string {
  const time = parseTime(value);
  if (Number.isNaN(time)) return '';
  return dayjs(time).isSame(dayjs(now), 'day') ? dayjs(time).format('HH:mm') : relativeTime(value, now);
}

/** The line under a tile: who did what, and when. */
export function suggestionLine(suggestion: Pick<Suggestion, 'reason' | 'at' | 'actorName' | 'count'>, now: number = Date.now()): string {
  const when = whenLabel(suggestion.at, now);
  const who = suggestion.actorName || 'Someone';
  switch (suggestion.reason) {
    case 'due_today':
      return `Due today · ${suggestion.count} ${suggestion.count === 1 ? 'task' : 'tasks'}`;
    case 'added_by':
      return `${who} added · ${when}`;
    case 'edited_by':
      return `${who} · ${when}`;
    case 'you_edited':
      return `You · ${when}`;
    case 'you_opened':
      return `You opened · ${when}`;
  }
}

/** "Monday 19 October · 3 tasks due today": the date, and the tasks due today when there are any. */
export function factsLine(now: dayjs.Dayjs): string {
  return now.format('dddd D MMMM');
}

/** "3 tasks due today", with "· 2 overdue" after it when some slipped (the same numbers as Today's header), or nothing when there are none: the facts line links it to Today in Tasks. */
export function dueTodayLabel(dueToday: number, overdue = 0): string | null {
  const late = overdue > 0 ? ` · ${overdue} overdue` : '';
  if (dueToday > 0) return `${dueToday} ${dueToday === 1 ? 'task' : 'tasks'} due today${late}`;
  return overdue > 0 ? `${overdue} overdue` : null;
}

/** The newest edit by someone else among the suggestions, for the greeting's last fact. */
export function lastEditBySomeoneElse(suggestions: readonly Suggestion[]): Suggestion | undefined {
  return suggestions.find((s) => s.reason === 'edited_by' && s.actorName !== '');
}
