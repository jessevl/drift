/**
 * @file smart.ts
 * @description Pure selectors for smart folders: the stored ones from the item snapshot, the entries the sidebar lists (built-ins and stored folders, honouring each person's overrides), and how a count shows (a coral pill only for "needs attention" with something to look at).
 * Used by: the sidebar section, the rail pins, the palette and the Drive rows.
 */
import { BUILTINS, type SmartBuiltin } from '@/features/smart/builtins';
import type { SmartDoc } from '@/items/smartDoc';
import type { Item } from '@/items/types';
import type { SmartPlacementOverride } from '../smartPrefsStore';

/** Live smart folders, by name. */
export function smartItems(byId: Readonly<Record<string, Item>>): Item[] {
  return Object.values(byId)
    .filter((item) => item.type === 'smart' && !item.deleted && !item.hidden)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

export interface SmartEntry {
  /** The id of a stored folder, or the `builtin:` key. */
  key: string;
  name: string;
  builtin: boolean;
  doc: SmartDoc;
  item?: Item;
}

export interface SmartPrefs {
  overrides: Readonly<Record<string, SmartPlacementOverride>>;
  hiddenBuiltins: Readonly<Record<string, true>>;
}

type Place = keyof SmartPlacementOverride;

/** Whether a smart folder shows in a place: the person's own choice, else the document's default. */
export function shownIn(entry: Pick<SmartEntry, 'key' | 'doc'>, place: Place, prefs: SmartPrefs): boolean {
  return prefs.overrides[entry.key]?.[place] ?? entry.doc.placement[place];
}

/**
 * The smart folders that can show anywhere: the built-ins the person did not hide, then the stored folders whose
 * document has been read. A folder whose rules cannot be read is left out.
 */
export function smartEntries(items: readonly Item[], docs: Readonly<Record<string, SmartDoc | null | undefined>>, prefs: SmartPrefs, builtins: readonly SmartBuiltin[] = BUILTINS): SmartEntry[] {
  const out: SmartEntry[] = builtins.filter((b) => !prefs.hiddenBuiltins[b.key]).map((b) => ({ key: b.key, name: b.name, builtin: true, doc: b.doc }));
  for (const item of items) {
    const doc = docs[item.id];
    if (doc) out.push({ key: item.id, name: item.name.replace(/\.dsmart$/i, ''), builtin: false, doc, item });
  }
  return out;
}

/** The entries that show in one place: the rail, or `'all'` for every entry (the Tasks pane and the overview list them whatever their placement). */
export function placedEntries(all: readonly SmartEntry[], place: 'rail' | 'all', prefs: SmartPrefs): SmartEntry[] {
  return place === 'all' ? [...all] : all.filter((entry) => shownIn(entry, place, prefs));
}

/** What a count looks like in a row: null for nothing to show, "attention" for the coral pill, "quiet" for a grey number. */
export function countStyle(entry: Pick<SmartEntry, 'doc'>, total: number | undefined): 'attention' | 'quiet' | null {
  if (total === undefined) return null;
  return entry.doc.placement.badge === 'attention' && total > 0 ? 'attention' : 'quiet';
}
