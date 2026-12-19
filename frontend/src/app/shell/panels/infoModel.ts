/**
 * @file infoModel.ts
 * @description The small decisions behind the one-scroll Info panel: whether an item has versions to show, where the dots of the Versions card's timeline sit and how the people row names people. Pure, so they are tested without a browser.
 * Used by: InfoPanel, InfoVersions.
 */
import { getTypeDef } from '@/items/registry';
import type { Item } from '@/items/types';

/** Whether the panel has versions to offer for this item: uploaded files and the types the registry marks as versioned. */
export function hasVersions(item: Pick<Item, 'type'>): boolean {
  return item.type === 'file' || getTypeDef(item.type).versioned;
}

/** Where each version's dot sits on the card's timeline, as a percentage from the oldest (0) to the newest (100) by time; a single version, or all at one moment, sit at the end. */
export function timelineDots(times: readonly number[]): number[] {
  if (times.length === 0) return [];
  const oldest = Math.min(...times);
  const span = Math.max(...times) - oldest;
  return times.map((time) => (span === 0 ? 100 : Math.round(((time - oldest) / span) * 1000) / 10));
}

/** "You", "You and Mila", "You, Mila and Jo": the people row's one line. */
export function peopleLine(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
