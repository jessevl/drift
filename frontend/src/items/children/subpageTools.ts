/**
 * @file subpageTools.ts
 * @description The pure parts of a page folder's subpage tools: the search over names and tags, the four sorts the Sort pill offers (Manual, Name, Last edited, Created), the four ways to group (None, Tag, Last edited, Edited by), the grouping itself, and the menu entries of the Sort and Group pills.
 *
 * The search is never saved; sort, grouping and filters live in the folder's view settings. Groups keep the order the sort gave inside them, so the list's keyboard order is the groups' order read top to bottom.
 * Used by: ChildrenView, the Subpages header, ListMode.
 */
import { parseTime } from '@/lib/format';
import { baseName } from '@/items/registry';
import type { Item, SortField, SortSpec, ViewSettings } from '@/items/types';
import { editorOf } from '@/items/ui/editedByLine';
import type { MenuEntry } from '@/items/ui/MenuList';

export const SUBPAGE_GROUPS = ['none', 'tag', 'edited', 'editor'] as const;
export type SubpageGroup = (typeof SUBPAGE_GROUPS)[number];

export const SUBPAGE_GROUP_LABELS: Record<SubpageGroup, string> = { none: 'None', tag: 'Tag', edited: 'Last edited', editor: 'Edited by' };

const SORT_FIELDS: ReadonlyArray<{ by: SortField; label: string; asc: string; desc: string }> = [
  { by: 'order', label: 'Manual', asc: '', desc: '' },
  { by: 'name', label: 'Name', asc: 'A to Z', desc: 'Z to A' },
  { by: 'updated', label: 'Last edited', asc: 'Oldest first', desc: 'Newest first' },
  { by: 'created', label: 'Created', asc: 'Oldest first', desc: 'Newest first' },
];

/** The group a stored value means; anything unknown groups nothing. */
export function readSubpageGroup(value: string): SubpageGroup {
  return SUBPAGE_GROUPS.find((g) => g === value) ?? 'none';
}

/** What the Sort pill says: the field, with its direction when it has one. */
export function subpageSortLabel(sort: SortSpec): string {
  const field = SORT_FIELDS.find((f) => f.by === sort.by) ?? SORT_FIELDS[0];
  if (!field || field.by === 'order') return 'Manual';
  return `${field.label} · ${sort.dir === 'desc' ? field.desc : field.asc}`;
}

/** Whether the sort is the manual order (the one the tree uses). */
export const isManualSort = (sort: SortSpec): boolean => sort.by === 'order';

/** Whether a subpage matches the search text: every word is in its name or one of its tags. */
export function matchesSearch(item: Pick<Item, 'name' | 'type' | 'tags'>, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [baseName(item), ...(item.tags ?? [])].join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export interface SubpageSection {
  key: string;
  label: string;
  items: Item[];
}

const DAY = 24 * 60 * 60 * 1000;

/** The recency bucket of a time, as the heading of a section: calendar today, the last seven days, the last thirty, earlier. */
export function recencyBucket(time: string, now: number): { rank: number; label: string } {
  const at = parseTime(time);
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  if (Number.isNaN(at) || now - at > 30 * DAY) return { rank: 3, label: 'Earlier' };
  if (at >= startOfToday) return { rank: 0, label: 'Today' };
  if (now - at <= 7 * DAY) return { rank: 1, label: 'This week' };
  return { rank: 2, label: 'This month' };
}

/** Splits the (already sorted) subpages into sections. `nameOf` turns a person's id into the name on the heading. */
export function groupSubpages(items: readonly Item[], by: SubpageGroup, now: number, nameOf: (userId: string) => string): SubpageSection[] {
  if (by === 'none') return [];
  const sections = new Map<string, SubpageSection & { rank: number }>();
  const put = (key: string, label: string, rank: number, item: Item) => {
    const section = sections.get(key) ?? { key, label, items: [], rank };
    section.items.push(item);
    sections.set(key, section);
  };
  for (const item of items) {
    if (by === 'tag') {
      // A page with several tags sits under the first; the untagged come last.
      const tag = item.tags?.[0];
      if (tag) put(`tag:${tag.toLowerCase()}`, tag, 0, item);
      else put('tag:', 'Untagged', 1, item);
    } else if (by === 'edited') {
      const bucket = recencyBucket(item.updated, now);
      put(`edited:${bucket.rank}`, bucket.label, bucket.rank, item);
    } else {
      const id = editorOf(item);
      if (id) put(`editor:${id}`, nameOf(id), 0, item);
      else put('editor:', 'Unknown', 1, item);
    }
  }
  const list = [...sections.values()];
  // Tags and people read alphabetically; the recency buckets keep their order; the catch-all group is last.
  return list.sort((a, b) => a.rank - b.rank || (by === 'edited' ? 0 : a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })));
}

type OnChange = (patch: Partial<ViewSettings>) => void;

/** The Sort pill's menu: the field (Manual first), then the direction for every field but Manual. */
export function subpageSortEntries(sort: SortSpec, onChange: OnChange): MenuEntry[] {
  const current = SORT_FIELDS.find((f) => f.by === sort.by) ?? SORT_FIELDS[0];
  const entries: MenuEntry[] = SORT_FIELDS.map((field, index) => ({
    id: `sort-${field.by}`,
    label: field.label,
    heading: index === 0 ? 'Sort by' : undefined,
    checked: sort.by === field.by,
    onSelect: () => onChange({ sort: { by: field.by, dir: sort.by === field.by ? sort.dir : field.by === 'updated' || field.by === 'created' ? 'desc' : 'asc' } }),
  }));
  if (current && current.by !== 'order') {
    entries.push({
      id: 'sort-direction',
      label: 'Direction',
      divider: true,
      onSelect: () => undefined,
      segments: {
        value: sort.dir,
        options: [
          { id: 'asc', label: current.asc },
          { id: 'desc', label: current.desc },
        ],
        onPick: (dir) => onChange({ sort: { by: sort.by, dir: dir === 'desc' ? 'desc' : 'asc' } }),
      },
    });
  }
  return entries;
}

/** The Group pill's menu. */
export function subpageGroupEntries(groupBy: SubpageGroup, onChange: OnChange): MenuEntry[] {
  return SUBPAGE_GROUPS.map((by, index) => ({
    id: `group-${by}`,
    label: SUBPAGE_GROUP_LABELS[by],
    heading: index === 0 ? 'Group by' : undefined,
    checked: groupBy === by,
    onSelect: () => onChange({ groupBy: by }),
  }));
}
