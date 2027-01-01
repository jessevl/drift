/**
 * @file peopleModel.ts
 * @description Pure helpers of the person page and the review queue: a person's photos grouped by the month they were taken and laid out in lines of square tiles, the title of a person (or of an unnamed group), and the review question.
 * Used by: PersonPhotos, PersonPage, ReviewView.
 */
import type { FacePerson } from "@/api/facesApi";
import type { Item } from "@/items/types";
import { localTaken, monthLabel, monthOf } from "../photoFacts";

export interface MonthGroup {
  month: string;
  label: string;
  items: Item[];
}

/** Photos newest first (as the timeline sends them) into month groups, in the same order. */
export function groupByMonth(items: readonly Item[], locale?: string): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const item of items) {
    const month = monthOf(localTaken(item));
    const last = groups[groups.length - 1];
    if (last && last.month === month) last.items.push(item);
    else groups.push({ month, label: monthLabel(month, locale), items: [item] });
  }
  return groups;
}

/** One line of the person page: a month's heading, or a row of its tiles. */
export type PersonLine = { kind: "heading"; month: string; label: string } | { kind: "tiles"; month: string; label: string; items: Item[] };

/** The narrowest a tile may be, and the gap between tiles. */
export const TILE_MIN = 132;
export const TILE_GAP = 4;
/** A month's heading with the space above and below it; the first has nothing above it. */
export const HEADING_HEIGHT = 46;

/** How many square tiles fit in `width`, and the side of each. */
export function tileColumns(width: number): { columns: number; side: number } {
  const columns = Math.max(1, Math.floor((width + TILE_GAP) / (TILE_MIN + TILE_GAP)));
  return { columns, side: Math.max(0, (width - TILE_GAP * (columns - 1)) / columns) };
}

/** The months as lines, so that only the lines in view need to exist. */
export function personLines(groups: readonly MonthGroup[], columns: number): PersonLine[] {
  const lines: PersonLine[] = [];
  for (const { month, label, items } of groups) {
    lines.push({ kind: "heading", month, label });
    for (let i = 0; i < items.length; i += columns) lines.push({ kind: "tiles", month, label, items: items.slice(i, i + columns) });
  }
  return lines;
}

export const personTitle = (person: Pick<FacePerson, "name">): string => person.name || "Unnamed person";

export const reviewQuestion = (person: Pick<FacePerson, "name">): string => (person.name ? `Is this ${person.name}?` : "Is this the same person?");
