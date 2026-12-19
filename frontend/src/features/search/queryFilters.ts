/**
 * @file queryFilters.ts
 * @description Plain-language filters for the command palette (pure): "pdf from Mila last week" becomes the chips PDF, from Mila and Past 7 days, and the text left to search. Finished words only (a word is finished when a space follows it), so typing "pdf" never jumps before the space; `type:pdf` and `from:Mila` work too. Also the words that describe a set of filters, for chips and recent searches.
 *
 * Used by: the command palette, its recent searches.
 */
import { kindLabel, type GlyphKind } from '@/items/glyphKinds';
import { MODIFIED_RANGES, type ItemFilters, type ModifiedRange } from '@/items/viewSettings';

export interface Person {
  id: string;
  name: string;
}

/** The palette's filters: a listing's, plus "due soon", which only tasks can answer (the server's `due=soon`). */
export interface PaletteFilters extends ItemFilters {
  due?: 'soon';
}

export interface Extracted {
  filters: PaletteFilters;
  /** The text without the words that became filters. */
  rest: string;
}

const KIND_WORDS: Record<string, GlyphKind> = {
  pdf: 'pdf', pdfs: 'pdf',
  image: 'image', images: 'image', photo: 'image', photos: 'image', picture: 'image', pictures: 'image',
  video: 'video', videos: 'video',
  audio: 'audio', music: 'audio',
  spreadsheet: 'sheet', spreadsheets: 'sheet', sheet: 'sheet', sheets: 'sheet',
  document: 'document', documents: 'document', doc: 'document', docs: 'document',
  slides: 'slides', presentation: 'slides', presentations: 'slides',
  archive: 'archive', archives: 'archive', zip: 'archive', zips: 'archive',
  page: 'page', pages: 'page',
  board: 'whiteboard', boards: 'whiteboard', whiteboard: 'whiteboard', whiteboards: 'whiteboard',
  folder: 'folder', folders: 'folder',
};

/** Phrases (lower case, words joined by spaces) and the range they mean; longest first. */
const TIME_PHRASES: Array<[string, ModifiedRange]> = [
  ['last 7 days', 'week'],
  ['past 7 days', 'week'],
  ['last 30 days', 'month'],
  ['past 30 days', 'month'],
  ['this week', 'week'],
  ['last week', 'week'],
  ['past week', 'week'],
  ['this month', 'month'],
  ['last month', 'month'],
  ['past month', 'month'],
  ['this year', 'year'],
  ['last year', 'year'],
  ['past year', 'year'],
  ['today', 'today'],
];

const lower = (word: string | undefined): string => (word ?? '').toLowerCase();

/** How many words from `at` name a person ("Mila", "Mila Smith"); 0 when none. */
function personAt(words: readonly string[], at: number, people: readonly Person[]): { count: number; person: Person } | null {
  for (const count of [2, 1]) {
    const phrase = words.slice(at, at + count).map(lower).join(' ');
    if (phrase === '' || words.length < at + count) continue;
    const match = people.find((p) => lower(p.name) === phrase) ?? (count === 1 ? people.find((p) => lower(p.name.split(/\s+/)[0]) === phrase) : undefined);
    if (match) return { count, person: match };
  }
  return null;
}

/**
 * Pulls the filter words out of the finished words of `text`. `me` is the signed-in user, for "from me".
 * The last word stays text unless a space follows it.
 */
export function extractFilters(text: string, people: readonly Person[], me = ''): Extracted {
  const finished = /\s$/.test(text);
  const words = text.split(/\s+/).filter(Boolean);
  const checkable = finished ? words.length : Math.max(words.length - 1, 0);
  const filters: PaletteFilters = {};
  const kept: string[] = [];
  const addKind = (kind: GlyphKind) => {
    filters.kinds = [...new Set([...(filters.kinds ?? []), kind])];
  };
  const addPerson = (id: string) => {
    filters.people = [...new Set([...(filters.people ?? []), id])];
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    if (i >= checkable) {
      kept.push(word);
      continue;
    }
    const w = lower(word);

    const typed = /^type:(.+)$/.exec(w)?.[1];
    if (typed && KIND_WORDS[typed]) {
      addKind(KIND_WORDS[typed]);
      continue;
    }
    const fromColon = /^(?:from|by):(.+)$/.exec(word);
    if (fromColon?.[1]) {
      const person = lower(fromColon[1]) === 'me' ? people.find((p) => p.id === me) : personAt([fromColon[1]], 0, people)?.person;
      if (person) {
        addPerson(person.id);
        continue;
      }
    }
    if ((w === 'from' || w === 'by') && i + 1 < checkable) {
      if (lower(words[i + 1]) === 'me' && me) {
        addPerson(me);
        i += 1;
        continue;
      }
      const found = personAt(words.slice(0, checkable), i + 1, people);
      if (found) {
        addPerson(found.person.id);
        i += found.count;
        continue;
      }
    }
    const phrase = TIME_PHRASES.find(([text3]) => {
      const n = text3.split(' ').length;
      return i + n <= checkable && words.slice(i, i + n).map(lower).join(' ') === text3;
    });
    if (phrase) {
      filters.modified = phrase[1];
      i += phrase[0].split(' ').length - 1;
      continue;
    }
    // "task list(s)" is two words.
    if ((w === 'task' || w === 'tasks') && lower(words[i + 1]).startsWith('list') && i + 1 < checkable) {
      addKind('tasks');
      i += 1;
      continue;
    }
    const kind = KIND_WORDS[w];
    if (kind) {
      addKind(kind);
      continue;
    }
    kept.push(word);
  }
  return { filters, rest: kept.join(' ') + (finished && kept.length > 0 ? ' ' : '') };
}

/** Adds the new filters to the current ones (kinds and people join; the newest time range wins). */
export function mergeFilters(current: PaletteFilters, added: PaletteFilters): PaletteFilters {
  const merged: PaletteFilters = { ...current };
  if (added.due) merged.due = added.due;
  if (added.kinds?.length) merged.kinds = [...new Set([...(current.kinds ?? []), ...added.kinds])];
  if (added.people?.length) merged.people = [...new Set([...(current.people ?? []), ...added.people])];
  if (added.modified && added.modified !== 'any') merged.modified = added.modified;
  return merged;
}

export const MODIFIED_LABELS: Record<ModifiedRange, string> = { any: 'Any time', today: 'Today', week: 'Past 7 days', month: 'Past 30 days', year: 'Past year' };

export interface FilterChip {
  /** Which part of the filters the chip removes. */
  key: string;
  label: string;
  tone: 'kind' | 'person' | 'time';
}

/** One chip per kind, person, time range and due window, in the order they read ("PDF", "from Mila", "Past 7 days", "Due soon"). */
export function filterChips(filters: PaletteFilters, nameOf: (id: string) => string): FilterChip[] {
  return [
    ...(filters.kinds ?? []).map((kind): FilterChip => ({ key: `kind:${kind}`, label: kindLabel(kind), tone: 'kind' })),
    ...(filters.people ?? []).map((id): FilterChip => ({ key: `person:${id}`, label: `from ${nameOf(id)}`, tone: 'person' })),
    ...(filters.modified && MODIFIED_RANGES.includes(filters.modified) && filters.modified !== 'any' ? [{ key: 'time', label: MODIFIED_LABELS[filters.modified], tone: 'time' as const }] : []),
    ...(filters.due ? [{ key: 'due', label: 'Due soon', tone: 'time' as const }] : []),
  ];
}

/** The filters without the chip with this key. */
export function withoutChip(filters: PaletteFilters, key: string): PaletteFilters {
  const next: PaletteFilters = { ...filters };
  if (key === 'time') delete next.modified;
  else if (key === 'due') delete next.due;
  else if (key.startsWith('kind:')) next.kinds = (filters.kinds ?? []).filter((kind) => `kind:${kind}` !== key);
  else if (key.startsWith('person:')) next.people = (filters.people ?? []).filter((id) => `person:${id}` !== key);
  if (!next.kinds?.length) delete next.kinds;
  if (!next.people?.length) delete next.people;
  return next;
}
