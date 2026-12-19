/**
 * @file aiEntries.ts
 * @description The palette's results from Compass, placed below the exact matches (before Commands, People and Create): "By meaning", pages and files about what was typed, and "By picture", photos whose picture shows it (its heading says so: "photos that show “…”"). An item already listed above is not repeated. They are found, not written, so they wear no AI mark; the group's name says how they were found. Pure, so the rules are tested.
 * Used by: the command palette.
 */
import type { MeaningHit } from '@/api/compassApi';
import type { ItemType } from '@/items/types';
import type { PaletteEntry } from './paletteEntries';

const LATER = new Set(['Commands', 'People', 'Create']);

function scopeOf(type: ItemType): 'files' | 'pages' | 'tasks' {
  return type === 'page' ? 'pages' : type === 'tasks' ? 'tasks' : 'files';
}

function toEntry(hit: MeaningHit, group: 'By meaning' | 'By picture'): PaletteEntry {
  return {
    id: `ai-${group === 'By meaning' ? 'meaning' : 'picture'}-${hit.id}`,
    group,
    scope: scopeOf(hit.type),
    title: hit.name,
    subtitle: hit.folders ? hit.folders.filter(Boolean).join(' / ') || 'Drive' : 'Drive',
    type: hit.type,
    icon: hit.icon || undefined,
    mime: hit.mime || undefined,
    ...(hit.thumbs && group === 'By picture' ? { thumbs: hit.thumbs } : {}),
    editor: hit.updatedBy || undefined,
    highlight: false,
    action: { kind: 'open', id: hit.id, type: hit.type },
  };
}

/** The entries with Compass's results put in below the exact matches; items already listed are left out. */
export function withAiEntries(entries: readonly PaletteEntry[], meaning: readonly MeaningHit[], pictures: readonly MeaningHit[]): PaletteEntry[] {
  if (meaning.length === 0 && pictures.length === 0) return [...entries];
  const listed = new Set(entries.flatMap((entry) => (entry.action.kind === 'open' ? [entry.action.id] : [])));
  const byMeaning = meaning.filter((hit) => !listed.has(hit.id)).map((hit) => toEntry(hit, 'By meaning'));
  for (const entry of byMeaning) if (entry.action.kind === 'open') listed.add(entry.action.id);
  const byPicture = pictures.filter((hit) => !listed.has(hit.id)).map((hit) => toEntry(hit, 'By picture'));
  const at = entries.findIndex((entry) => LATER.has(entry.group));
  const cut = at < 0 ? entries.length : at;
  return [...entries.slice(0, cut), ...byMeaning, ...byPicture, ...entries.slice(cut)];
}
