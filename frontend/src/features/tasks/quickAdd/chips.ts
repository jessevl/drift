/**
 * @file chips.ts
 * @description The quick-add chips: when a word is finished (a space follows it) and it reads as a date, priority, list or tag, it leaves the text and becomes a chip in front of the field; Backspace in an empty field turns the last chip back into text. Also the labels of the chips and the "Lands in <list> · date · priority" preview (an overdue date says so, a tag the workspace does not have yet is named "new tag #x"). Pure, so the rules are tested.
 *
 * The chips keep the words as typed, so the line that is read on Enter is the chips followed by the text, and the one parser (`scanQuickAdd`) decides what a word means.
 * Used by: the quick-add field.
 */
import dayjs from 'dayjs';
import { describeRecurrence } from '@/lib/recurrenceUtils';
import type { Priority } from '../types';
import { formatDuration, formatMinutes, parseDurationWord, parseTimeWord } from '@/lib/taskTime';
import { timeRangeLabel } from './naturalPhrases';
import { scanQuickAdd, type QuickAdd, type QuickAddExtra, type QuickAddList, type QuickAddToken, type QuickAddTokenKind } from './parseQuickAdd';

export interface QuickChip {
  raw: string;
  kind: QuickAddTokenKind;
}

export interface ChipState {
  chips: QuickChip[];
  /** The text left in the field. */
  value: string;
}

const PRIORITY_NUMBER: Record<Priority, number> = { High: 1, Medium: 2, Low: 3 };

function isChip(token: QuickAddToken): token is QuickChip {
  return token.kind !== null;
}

/** The line the parser reads: the chips' words, then the text. */
export function chipLine(chips: readonly QuickChip[], value: string): string {
  return [...chips.map((c) => c.raw), value].join(' ').trim();
}

/** Moves the finished words that read as a token out of the text and into chips. A word still being typed stays text. */
export function commitChips(state: ChipState, lists: readonly QuickAddList[], extra: QuickAddExtra = {}): ChipState {
  if (!/\s$/.test(state.value) || state.value.trim() === '') return state;
  const tokens = scanQuickAdd(chipLine(state.chips, state.value), lists, extra).tokens;
  const chips = tokens.filter(isChip);
  if (chips.length === state.chips.length) return state;
  // "#Q1 " may be the start of a list called "Q1 roadmap": the last word waits for the next one.
  const lastToken = tokens[tokens.length - 1];
  if (lastToken?.kind === 'list' && !lastToken.raw.includes(' ')) {
    const head = lastToken.raw.slice(1).toLowerCase();
    if (!lists.some((l) => l.name.toLowerCase() === head) && lists.some((l) => l.name.toLowerCase().startsWith(`${head} `))) return state;
  }
  const rest = tokens.filter((t) => !isChip(t)).map((t) => t.raw);
  return { chips, value: rest.length > 0 ? `${rest.join(' ')} ` : '' };
}

/** Backspace in an empty field: the last chip goes back to text, to be edited. */
export function unchipLast(state: ChipState): ChipState {
  const last = state.chips[state.chips.length - 1];
  if (!last) return state;
  return { chips: state.chips.slice(0, -1), value: state.value ? `${last.raw} ${state.value}` : last.raw };
}

/** What a chip says: the word without its sigil, a priority as "P2". */
export function chipLabel(chip: QuickChip, parsed: QuickAdd, lists: readonly QuickAddList[], extra: QuickAddExtra = {}): string {
  switch (chip.kind) {
    case 'assignee':
      return extra.members?.find((m) => m.id === parsed.assignee)?.name.split(/\s+/)[0] ?? chip.raw.replace(/^@/, '');
    case 'section':
      return extra.sections?.find((s) => s.id === parsed.sectionId)?.name ?? chip.raw.replace(/^\//, '');
    case 'priority':
      return parsed.priority ? `P${PRIORITY_NUMBER[parsed.priority]}` : chip.raw;
    case 'list':
      return lists.find((l) => l.id === parsed.list)?.name ?? chip.raw.replace(/^#/, '');
    case 'tag':
      return chip.raw.replace(/^[#+]/, '');
    case 'date':
      return chip.raw.replace(/^@/, '').replace(/^./, (c) => c.toUpperCase());
    case 'time': {
      const range = timeRangeLabel(chip.raw);
      if (range) return range;
      const minutes = parseTimeWord(chip.raw.replace(/^at\s+/i, ''));
      return minutes === null ? chip.raw : formatMinutes(minutes);
    }
    case 'repeat':
      return parsed.recurrence ? describeRecurrence(parsed.recurrence) : chip.raw;
    case 'duration': {
      const minutes = parseDurationWord(chip.raw.replace(/^for\s+/i, '')) ?? parsed.durationMinutes ?? null;
      return minutes === null ? chip.raw : formatDuration(minutes);
    }
  }
}

/** The pieces of "Lands in <list> · date · priority": the list name always, the date and priority when there are some. `section` is set when the first of `rest` is the section (or "no section") of a list with sections: the field makes it a button. */
/** A due day as the preview says it: "Thursday 10 Dec", with the year when it is not this one and ", overdue" when it has gone. */
function dueDay(iso: string, time: number | undefined): string {
  const day = dayjs(iso);
  const today = dayjs().startOf('day');
  return `${day.format(day.year() === today.year() ? 'dddd D MMM' : 'dddd D MMM YYYY')}${time === undefined ? '' : `, ${formatMinutes(time)}`}${day.isBefore(today, 'day') ? ', overdue' : ''}`;
}

/** `knownTags`: the workspace's tags; a tag of the line that is not one of them is named ("new tag #work"), so a typo does not make a tag unnoticed. */
export function previewParts(parsed: QuickAdd, listName: string, fallbackDue?: string, extra: QuickAddExtra = {}, knownTags?: readonly string[]): { list: string; rest: string[]; section?: true } {
  const rest: string[] = [];
  const named = extra.sections?.find((s) => s.id === parsed.sectionId);
  if (named) rest.push(`section ${named.name}`);
  // A list with sections says where a task with none goes, so "No section" is a place and not a gap.
  else if (extra.sections?.some((s) => s.list === (parsed.list ?? extra.defaultList))) rest.push('no section');
  const section = rest.length > 0;
  const person = extra.members?.find((m) => m.id === parsed.assignee);
  if (person) rest.push(`assigned to ${person.name.split(/\s+/)[0] ?? person.name}`);
  const due = parsed.dueDate ?? fallbackDue;
  if (due) rest.push(dueDay(due, parsed.dueTime));
  else if (parsed.dueTime !== undefined) rest.push(`today, ${formatMinutes(parsed.dueTime)}`);
  if (parsed.durationMinutes !== undefined) rest.push(`for ${formatDuration(parsed.durationMinutes)}`);
  if (parsed.recurrence) rest.push(describeRecurrence(parsed.recurrence).toLowerCase());
  if (parsed.priority) rest.push(`priority ${PRIORITY_NUMBER[parsed.priority]}`);
  if (knownTags) {
    const known = new Set(knownTags.map((t) => t.toLowerCase()));
    for (const tag of parsed.tags) if (!known.has(tag.toLowerCase())) rest.push(`new tag #${tag}`);
  }
  return section ? { list: listName, rest, section: true } : { list: listName, rest };
}
