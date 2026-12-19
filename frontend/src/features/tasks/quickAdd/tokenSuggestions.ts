/**
 * @file tokenSuggestions.ts
 * @description What to suggest while a quick-add line is typed: after `#` the lists and tags, after `@` the friendly dates, after `!` the three priorities, after `+` the known tags. Accepting one writes the finished token into the line (it stays in the text and is read when the task is added).
 * Based on planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx (the token dropdown)
 *
 * An accepted
 * token stays visible in the line, so what the line says is what the task gets. Pure, so the rules are tested.
 * Used by: the quick-add field and the create form.
 */
import { FRIENDLY_DATES, friendlyToISO, getTokenAt } from '@/lib/suggestions';
import { listNamed, listSlug, type QuickAddExtra, type QuickAddList } from './parseQuickAdd';

export interface TokenSuggestion {
  key: string;
  kind: 'list' | 'tag' | 'date' | 'prio' | 'person' | 'section';
  label: string;
  /** A quiet second column: the date a word means, the `!1` shortcut. */
  hint?: string;
  /** The token that replaces the one being typed. */
  insert: string;
}

export interface SuggestionState {
  /** The range of the token being typed, to replace. */
  start: number;
  end: number;
  items: TokenSuggestion[];
}

const PRIORITY_ITEMS: TokenSuggestion[] = [
  { key: '1', kind: 'prio', label: 'High', hint: '!1', insert: '!1' },
  { key: '2', kind: 'prio', label: 'Medium', hint: '!2', insert: '!2' },
  { key: '3', kind: 'prio', label: 'Low', hint: '!3', insert: '!3' },
];

/** The suggestions for the token at the caret, or null when there is none to offer. */
export function suggestionsAt(value: string, caret: number, lists: readonly QuickAddList[], tags: readonly string[], extra: QuickAddExtra = {}): SuggestionState | null {
  // `/` starts a section of the list the line lands in; it is no token of the shared reader.
  const slash = /(?:^|\s)\/([^\s/]*)$/.exec(value.slice(0, caret));
  if (slash) {
    const query = (slash[1] ?? '').toLowerCase();
    const here = (extra.sections ?? []).filter((s) => s.list === extra.defaultList && (listSlug(s.name).includes(query) || s.name.toLowerCase().includes(query)));
    const start = caret - (slash[1]?.length ?? 0) - 1;
    return here.length > 0 ? { start, end: caret, items: here.map((s): TokenSuggestion => ({ key: `section:${s.id}`, kind: 'section', label: s.name, hint: 'Section', insert: `/${listSlug(s.name)}` })) } : null;
  }
  const token = getTokenAt(value, caret, lists.map((l) => ({ title: l.name })));
  if (!token) return null;
  const query = token.token.toLowerCase();
  let items: TokenSuggestion[];

  if (token.type === 'list') {
    // "#" names a list, or else a tag. The first item is what Enter will do with the word as typed (the list it reads as, else the tag), so the popup never implies a list when Enter files a tag; the other matches follow.
    const wanted = query.replace(/\s+/g, '-');
    const asList = query === '' ? undefined : listNamed(token.token, lists);
    const listItem = (l: QuickAddList): TokenSuggestion => ({ key: `list:${l.id}`, kind: 'list', label: l.name, hint: 'List', insert: `#${listSlug(l.name)}` });
    const known = tags.find((t) => t.toLowerCase() === query);
    const lead: TokenSuggestion[] = asList
      ? [listItem(asList)]
      : query === ''
        ? []
        : [{ key: `tag:${known ?? query}`, kind: 'tag', label: known ? `Tag “${known}”` : `New tag “${token.token}”`, hint: 'Tag', insert: `#${known ?? token.token}` }];
    items = [
      ...lead,
      ...lists.filter((l) => l !== asList && (l.name.toLowerCase().includes(query) || listSlug(l.name).includes(wanted))).map(listItem),
      ...tags.filter((t) => t.toLowerCase().includes(query) && t !== known).map((t): TokenSuggestion => ({ key: `tag:${t}`, kind: 'tag', label: t, hint: 'Tag', insert: `#${t}` })),
    ];
  } else if (token.type === 'date') {
    const compact = query.replace(/\s+/g, '');
    items = [
      ...FRIENDLY_DATES.filter((d) => d.replace(/\s+/g, '').startsWith(compact)).map((d) => ({
        key: `date:${d}`,
        kind: 'date' as const,
        label: d.charAt(0).toUpperCase() + d.slice(1),
        hint: friendlyToISO(d),
        insert: `@${d}`,
      })),
      // `@` also names a person of the workspace, who the task is assigned to.
      ...(extra.members ?? [])
        .filter((m) => query !== '' && (listSlug(m.name).includes(compact) || m.name.toLowerCase().includes(query)))
        .map((m): TokenSuggestion => ({ key: `person:${m.id}`, kind: 'person', label: m.name, hint: 'Assign', insert: `@${listSlug(m.name).split('-')[0] ?? ''}` })),
    ];
  } else if (token.type === 'prio') {
    items = token.token === '' ? PRIORITY_ITEMS : [];
  } else {
    items = tags.filter((t) => t.toLowerCase().includes(query)).map((t) => ({ key: `tag:${t}`, kind: 'tag' as const, label: t, insert: `+${t}` }));
    if (query && !tags.some((t) => t.toLowerCase() === query)) items.push({ key: `new:${query}`, kind: 'tag', label: `New tag “${query}”`, insert: `+${query}` });
  }

  return items.length > 0 ? { start: token.start, end: token.end, items } : null;
}

/** The line and caret after accepting a suggestion: the token is replaced and a space follows, ready for more. */
export function applySuggestion(value: string, state: SuggestionState, item: TokenSuggestion): { value: string; caret: number } {
  const before = value.slice(0, state.start);
  const after = value.slice(state.end).replace(/^\s+/, '');
  const inserted = `${item.insert} `;
  return { value: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}
