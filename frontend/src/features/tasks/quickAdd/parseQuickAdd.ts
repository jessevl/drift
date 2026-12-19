/**
 * @file parseQuickAdd.ts
 * @description Reads a quick-add line: "Order skirting boards Friday #renovation !1 +urgent" becomes the title "Order skirting boards" with a due date, a tag, a priority and (when #name is a list) a list. Pure, so the rules are tested.
 * Based on planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx (handleSubmit's #, @ and + extraction) and lib/suggestions.ts
 *
 * Tokens: `every tue`, `every day`, `every weekday`, `every week`, `every month` a repeat (its first day is the next such weekday, or today); `@date` or a bare "today", "tomorrow", a weekday, "next week" / "next weekend" / "next month" or `2026-10-09`
 * sets the due date (the first one wins; a bare date word counts only on its own, so "Friday's meeting" stays a title);
 * `!1` `!2` `!3` (or `!high` `!medium` `!low`) the priority; a short weekday before a time (`fri 10am`), a time of day (`10:00`, `10am`, `at 3pm`) and a length (`for 30m`, `for 1h30m`), the first of each wins; `@name` a person of the workspace (when it is no date) to assign; `/name` a section of the list the line lands in; `+tag` a tag; `#name` the list whose name starts with it (`#renovation-plan` for "Renovation plan"), and
 * when no list does, a tag (so "#renovation" works without a list of that name).
 * Used by: the quick-add field and the create form.
 */
import { friendlyToISO, mapPriorityToken, WEEKDAYS } from '@/lib/suggestions';
import { firstRepeatDay } from '@/lib/recurrenceUtils';
import type { Priority, RecurrencePattern } from '../types';
import { parseDurationWord, parseTimeWord } from '@/lib/taskTime';
import dayjs from 'dayjs';
import { parseBareHour, readPhrase, TOMORROW_ALIASES, unreadDateWords } from './naturalPhrases';

export interface QuickAddList {
  id: string;
  name: string;
}

export interface QuickAddMember {
  /** The user id the task is assigned to. */
  id: string;
  name: string;
}

export interface QuickAddSection {
  id: string;
  name: string;
  /** The list the section belongs to. */
  list: string;
}

/** What the line may name beyond the lists: people (`@sam`) and the sections of the list it lands in (`/errands`). */
export interface QuickAddExtra {
  members?: readonly QuickAddMember[];
  sections?: readonly QuickAddSection[];
  /** The list the line lands in when it names none with `#`: its sections are the ones `/` finds. */
  defaultList?: string | undefined;
  /** A date in numbers ("5/1") is day then month; the field passes the locale's order (`localeDayFirst`). */
  dayFirst?: boolean;
}

export interface QuickAdd {
  title: string;
  assignee?: string;
  sectionId?: string;
  dueDate?: string;
  /** Minutes after midnight. */
  dueTime?: number;
  /** Minutes. */
  durationMinutes?: number;
  priority?: Priority;
  tags: string[];
  list?: string;
  /** "every tue", "every day", "every weekday": the repeat; the due date is the first day of it (today unless a day was typed). */
  recurrence?: RecurrencePattern;
  /** Words left in the title that look like a date or a time of day but were not understood (shown as a hint, never dropped silently). */
  unread?: string[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Multi-word date phrases, longest first so "next weekend" wins over "next week". */
const PHRASES = ['next weekend', 'next month', 'next week'];
const WORD_DATES = new Set(['today', 'tomorrow', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']);
/** Short weekdays count as a date only before a time ("fri 10am"), so "Sun cream" stays a title. */
const WEEKDAY_SHORT: Record<string, string> = { sun: 'sunday', mon: 'monday', tue: 'tuesday', tues: 'tuesday', wed: 'wednesday', weds: 'wednesday', thu: 'thursday', thur: 'thursday', thurs: 'thursday', fri: 'friday', sat: 'saturday' };
const WEEKDAY_NAMES = new Set(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']);
const WORD_PRIORITIES: Record<string, Priority> = { high: 'High', medium: 'Medium', low: 'Low' };

function priorityOf(word: string): Priority | null {
  const named = WORD_PRIORITIES[word.toLowerCase()];
  return named ?? mapPriorityToken(word);
}

/** A list name as it is written in a token: lower case, words joined by dashes ("Renovation plan" is `#renovation-plan`). */
export function listSlug(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, '-');
}

/** The list whose name or slug starts with the word (an exact one wins), ignoring case. */
export function listNamed(word: string, lists: readonly QuickAddList[]): QuickAddList | undefined {
  const needle = word.toLowerCase();
  return (
    lists.find((l) => l.name.toLowerCase() === needle || listSlug(l.name) === needle) ??
    lists.find((l) => l.name.toLowerCase().startsWith(needle) || listSlug(l.name).startsWith(needle))
  );
}

/** At most this many words of a `#list` token are tried as one name. */
const MAX_LIST_WORDS = 5;

/** `#Q1 roadmap`: the longest run of words from `at` (the `#word`) that spells a list's name exactly (case and dashes ignored), when it is two words or more. */
export function multiWordList(words: readonly string[], at: number, lists: readonly QuickAddList[]): { list: QuickAddList; words: number } | undefined {
  for (let count = Math.min(MAX_LIST_WORDS, words.length - at); count >= 2; count--) {
    const spelled = words.slice(at, at + count).join(' ').slice(1).toLowerCase();
    const list = lists.find((l) => l.name.toLowerCase() === spelled || listSlug(l.name) === spelled);
    if (list) return { list, words: count };
  }
  return undefined;
}

/** The person whose name (or first name, or the start of it) the word is, ignoring case. */
function memberNamed(word: string, members: readonly QuickAddMember[]): QuickAddMember | undefined {
  const needle = word.toLowerCase();
  if (!needle) return undefined;
  const first = (m: QuickAddMember) => m.name.trim().toLowerCase().split(/\s+/)[0] ?? '';
  return members.find((m) => first(m) === needle || listSlug(m.name) === needle) ?? members.find((m) => listSlug(m.name).startsWith(needle));
}

/** The section of the list whose name or slug starts with the word (an exact one wins). */
function sectionNamed(word: string, sections: readonly QuickAddSection[]): QuickAddSection | undefined {
  const needle = word.toLowerCase();
  if (!needle) return undefined;
  return sections.find((s) => s.name.toLowerCase() === needle || listSlug(s.name) === needle) ?? sections.find((s) => listSlug(s.name).startsWith(needle));
}

/** A length typed as one word: "45m", "1h", "1h30m", and the short "1h30" (which `parseDurationWord` leaves for "for 1h30"). */
function bareLength(word: string): number | null {
  const split = /^(\d{1,2})h(\d{1,2})$/i.exec(word);
  if (split) {
    const total = Number(split[1]) * 60 + Number(split[2]);
    return Number(split[2]) < 60 && total >= 1 ? total : null;
  }
  return parseDurationWord(word);
}

/** "90 min", "2 hours": an amount and a unit word that cannot mean anything else (a bare "m" or "h" stays a title word). */
const LENGTH_UNIT_WORDS: Record<string, number> = { min: 1, mins: 1, minute: 1, minutes: 1, hr: 60, hrs: 60, hour: 60, hours: 60 };

/** "in Garden": the longest run of words after "in" that is exactly a list's name (ignoring case), so "in the morning" is only a list when one is called that. */
function inList(words: readonly string[], at: number, lists: readonly QuickAddList[]): { list: QuickAddList; words: number } | undefined {
  for (let count = Math.min(MAX_LIST_WORDS, words.length - at - 1); count >= 1; count--) {
    const spelled = words.slice(at + 1, at + 1 + count).join(' ').toLowerCase();
    const list = lists.find((l) => l.name.trim().toLowerCase() === spelled);
    if (list) return { list, words: count + 1 };
  }
  return undefined;
}

/** Priorities as "p1" (highest) to "p4" (none) in one word of their own; the app has High, Medium and Low, so p4 is read and sets nothing. */
const P_WORDS: Record<string, Priority | null> = { p1: 'High', p2: 'Medium', p3: 'Low', p4: null };

/** Leftover words that look like quick-add syntax but were not read: "p7", "!urgent", "@nobody", and a second length. Shown as a hint, never dropped. */
function unreadSyntaxWords(kept: readonly string[]): string[] {
  return kept.filter((word, i) => /^p\d+$/i.test(word) || /^![^!\s]+$/.test(word) || /^@[^@\s]+$/.test(word) || bareLength(word) !== null || (/^\d{1,4}$/.test(word) && LENGTH_UNIT_WORDS[(kept[i + 1] ?? '').toLowerCase()] !== undefined));
}

export type QuickAddTokenKind = 'date' | 'time' | 'duration' | 'priority' | 'tag' | 'list' | 'repeat' | 'assignee' | 'section';

/** A piece of the line: a word (or a two-word date phrase) with what it was read as, or `null` when it stays in the title. */
export interface QuickAddToken {
  raw: string;
  kind: QuickAddTokenKind | null;
}

/** What "every <word>" repeats: a unit, "weekday", or a day of the week (full or short name). */
function repeatOf(word: string): Pick<RecurrencePattern, 'type' | 'weekDays'> | null {
  const w = word.toLowerCase();
  if (w === 'day') return { type: 'daily' };
  if (w === 'week') return { type: 'weekly' };
  if (w === 'month') return { type: 'monthly' };
  if (w === 'year') return { type: 'yearly' };
  if (w === 'weekday' || w === 'weekdays') return { type: 'weekly', weekDays: [1, 2, 3, 4, 5] };
  const full = WEEKDAYS.indexOf(w);
  if (full > -1) return { type: 'weekly', weekDays: [full] };
  const short = WEEKDAY_SHORT[w];
  return short ? { type: 'weekly', weekDays: [WEEKDAYS.indexOf(short)] } : null;
}

export function parseQuickAdd(input: string, lists: readonly QuickAddList[], extra: QuickAddExtra = {}): QuickAdd {
  return scanQuickAdd(input, lists, extra).result;
}

/** Reads the line and also says which words were taken as what, in order (the quick-add field turns them into chips). */
export function scanQuickAdd(input: string, lists: readonly QuickAddList[], extra: QuickAddExtra = {}): { result: QuickAdd; tokens: QuickAddToken[] } {
  const result: QuickAdd = { title: '', tags: [] };
  const words = input.trim().split(/\s+/).filter(Boolean);
  // `/section` belongs to the list the line lands in, which a `#list` anywhere in the line may name.
  const namedList = words.map((w) => (w.startsWith('#') && w.length > 1 ? listNamed(w.slice(1), lists) : undefined)).find((l) => l !== undefined);
  const sectionsHere = (extra.sections ?? []).filter((s) => s.list === (namedList?.id ?? extra.defaultList));
  const kept: string[] = [];
  // A "p1".. word was read (p4 reads as no priority and sets none).
  let sawP = false;
  const tokens: QuickAddToken[] = [];

  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    const lower = word.toLowerCase();
    const next = (words[i + 1] ?? '').toLowerCase();

    // "every tue", "every day", "every weekday": a repeat of two words.
    const repeat = lower === 'every' && result.recurrence === undefined ? repeatOf(next) : null;
    if (repeat) {
      result.recurrence = { ...repeat, interval: 1, endType: 'never', anchorDate: '' };
      tokens.push({ raw: `${word} ${words[i + 1] ?? ''}`, kind: 'repeat' });
      i += 1;
      continue;
    }

    // Longer phrases: "Dec 24", "the 1st", "in 2 hours", "every other week", "3-4pm", "eod".
    const phrase2 = readPhrase(words, i, dayjs(), extra.dayFirst);
    if (phrase2) {
      const free =
        (phrase2.kind !== 'repeat' || result.recurrence === undefined) &&
        (phrase2.date === undefined || result.dueDate === undefined) &&
        (phrase2.time === undefined || result.dueTime === undefined) &&
        (phrase2.duration === undefined || result.durationMinutes === undefined);
      if (free) {
        if (phrase2.date !== undefined) result.dueDate = phrase2.date;
        if (phrase2.time !== undefined) result.dueTime = phrase2.time;
        if (phrase2.duration !== undefined) result.durationMinutes = phrase2.duration;
        if (phrase2.recurrence) result.recurrence = { ...phrase2.recurrence, endType: 'never', anchorDate: '' };
        tokens.push({ raw: words.slice(i, i + phrase2.words).join(' '), kind: phrase2.kind });
        i += phrase2.words - 1;
        continue;
      }
    }

    // Date phrases of two words, with or without the "@".
    const phrase = PHRASES.find((p) => `${lower.replace(/^@/, '')} ${next}` === p);
    if (phrase && result.dueDate === undefined) {
      result.dueDate = friendlyToISO(phrase);
      tokens.push({ raw: `${word} ${words[i + 1] ?? ''}`, kind: 'date' });
      i += 1;
      continue;
    }

    // "at 10am" and "for 30m" are two words; a bare "10:00" or "10am" is one.
    const atTime = lower === 'at' ? (parseTimeWord(next) ?? parseBareHour(next)) : null;
    const forLength = lower === 'for' ? parseDurationWord(next) : null;
    if (atTime !== null && result.dueTime === undefined) {
      result.dueTime = atTime;
      tokens.push({ raw: `${word} ${words[i + 1] ?? ''}`, kind: 'time' });
      i += 1;
      continue;
    }
    if (forLength !== null && result.durationMinutes === undefined) {
      result.durationMinutes = forLength;
      tokens.push({ raw: `${word} ${words[i + 1] ?? ''}`, kind: 'duration' });
      i += 1;
      continue;
    }
    const shortDay = WEEKDAY_SHORT[lower];
    if (shortDay && parseTimeWord(next) !== null && result.dueDate === undefined) {
      result.dueDate = friendlyToISO(shortDay);
      tokens.push({ raw: word, kind: 'date' });
      continue;
    }
    const bareTime = parseTimeWord(word);
    if (bareTime !== null && result.dueTime === undefined) {
      result.dueTime = bareTime;
      tokens.push({ raw: word, kind: 'time' });
      continue;
    }

    // "45m", "1h30" or "90 min" as words of their own: the length of the task (the first one wins; a second stays in the title and is flagged).
    const unitMinutes = LENGTH_UNIT_WORDS[next];
    const amount = /^\d{1,4}$/.test(word) && unitMinutes !== undefined ? Number(word) * unitMinutes : null;
    const lengthWord = bareLength(word);
    if ((lengthWord !== null || (amount !== null && amount >= 1 && amount <= 1440)) && result.durationMinutes === undefined) {
      result.durationMinutes = lengthWord ?? amount ?? 0;
      tokens.push({ raw: lengthWord === null ? `${word} ${words[i + 1] ?? ''}` : word, kind: 'duration' });
      if (lengthWord === null) i += 1;
      continue;
    }

    const pWord = P_WORDS[lower];
    if (pWord !== undefined && result.priority === undefined && !sawP) {
      if (pWord) result.priority = pWord;
      sawP = true;
      tokens.push({ raw: word, kind: 'priority' });
      continue;
    }

    // "in Garden": a list, only when the words are exactly a list's name.
    const inNamed = lower === 'in' && result.list === undefined && namedList === undefined ? inList(words, i, lists) : undefined;
    if (inNamed) {
      result.list = inNamed.list.id;
      tokens.push({ raw: words.slice(i, i + inNamed.words).join(' '), kind: 'list' });
      i += inNamed.words - 1;
      continue;
    }

    if (word.startsWith('@') && word.length > 1) {
      const dateWord = word.slice(1).toLowerCase();
      const date = ISO.test(word.slice(1)) ? word.slice(1) : friendlyToISO(TOMORROW_ALIASES.has(dateWord) ? 'tomorrow' : word.slice(1));
      if (date) {
        if (result.dueDate === undefined) {
          result.dueDate = date;
          tokens.push({ raw: word, kind: 'date' });
        } else {
          tokens.push({ raw: word, kind: null });
          kept.push(word);
        }
        continue;
      }
      const member = result.assignee === undefined ? memberNamed(word.slice(1), extra.members ?? []) : undefined;
      if (member) {
        result.assignee = member.id;
        tokens.push({ raw: word, kind: 'assignee' });
        continue;
      }
    } else if ((WORD_DATES.has(lower) || TOMORROW_ALIASES.has(lower) || ISO.test(word)) && result.dueDate === undefined) {
      result.dueDate = ISO.test(word) ? word : friendlyToISO(TOMORROW_ALIASES.has(lower) ? 'tomorrow' : lower);
      // "on friday": the "on" is part of the date, not of the title.
      const lead = kept[kept.length - 1]?.toLowerCase() === 'on' && tokens[tokens.length - 1]?.raw.toLowerCase() === 'on' && WEEKDAY_NAMES.has(lower);
      if (lead) {
        const on = kept.pop() ?? '';
        tokens.pop();
        tokens.push({ raw: `${on} ${word}`, kind: 'date' });
      } else tokens.push({ raw: word, kind: 'date' });
      continue;
    }

    if (word.startsWith('!') && word.length > 1) {
      const priority = priorityOf(word.slice(1));
      if (priority) {
        if (result.priority === undefined) {
          result.priority = priority;
          tokens.push({ raw: word, kind: 'priority' });
        } else {
          tokens.push({ raw: word, kind: null });
          kept.push(word);
        }
        continue;
      }
    }

    if (word.startsWith('/') && word.length > 1 && result.sectionId === undefined) {
      const section = sectionNamed(word.slice(1), sectionsHere);
      if (section) {
        result.sectionId = section.id;
        tokens.push({ raw: word, kind: 'section' });
        continue;
      }
    }

    if (word.startsWith('+') && word.length > 1) {
      const tag = lower.slice(1);
      if (!result.tags.includes(tag)) result.tags.push(tag);
      tokens.push({ raw: word, kind: 'tag' });
      continue;
    }

    if (word.startsWith('#') && word.length > 1) {
      const name = word.slice(1);
      // A list name of several words ("#Q1 roadmap"): the longest run of words that is exactly a list's name wins.
      const spanned = result.list === undefined ? multiWordList(words, i, lists) : undefined;
      const list = spanned?.list ?? (result.list === undefined ? listNamed(name, lists) : undefined);
      if (spanned) {
        result.list = spanned.list.id;
        tokens.push({ raw: words.slice(i, i + spanned.words).join(' '), kind: 'list' });
        i += spanned.words - 1;
        continue;
      }
      if (list) {
        result.list = list.id;
      } else if (!result.tags.includes(name.toLowerCase())) {
        result.tags.push(name.toLowerCase());
      }
      tokens.push({ raw: word, kind: list ? 'list' : 'tag' });
      continue;
    }

    kept.push(word);
    tokens.push({ raw: word, kind: null });
  }

  // A repeat needs a day to start on, and is anchored to it.
  if (result.recurrence) {
    if (result.dueDate === undefined) {
      const now = dayjs();
      let first = firstRepeatDay(result.recurrence, now.startOf('day'));
      // "every weekday 7am" typed after 7am: today's has gone, so the series starts on its next day.
      if (result.dueTime !== undefined && first === now.format('YYYY-MM-DD') && result.dueTime <= now.hour() * 60 + now.minute()) first = firstRepeatDay(result.recurrence, now.startOf('day').add(1, 'day'));
      result.dueDate = first;
    }
    result.recurrence = { ...result.recurrence, anchorDate: result.dueDate };
    if (result.recurrence.type === 'monthly') result.recurrence.monthlyType = 'dayOfMonth';
  }

  // A line that was only tokens still needs a title: keep the line as typed.
  result.title = kept.join(' ').trim() || input.trim();
  const unread = [...unreadDateWords(kept), ...unreadSyntaxWords(kept)];
  if (unread.length > 0) result.unread = unread;
  return { result, tokens };
}
