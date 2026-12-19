/**
 * @file memoryText.ts
 * @description The two lines on a Memories card: an "On this day" memory reads "One year ago" with its date and count under it ("12 October 2025 · 42 photos"); a trip or highlights memory keeps its own title with its kind and count ("Trip · 214 photos"). The card's accessible name stays the server's wording (kicker, title, count) so it does not depend on today's date.
 * Used by: MemoryCardButton.
 */
import type { MemoryCard } from "@/api/memoriesApi";
import { countText } from "@/items/albums/albumFacts";

const WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** "One year ago", "Three years ago", "12 years ago"; "Earlier" when the year is not in the past. */
export function yearsAgo(years: number): string {
  if (years < 1) return "Earlier";
  if (years === 1) return "One year ago";
  return `${WORDS[years] ?? years} years ago`;
}

export function memoryCardText(memory: Pick<MemoryCard, "kind" | "kicker" | "title" | "itemCount" | "startAt">, now: Date): { title: string; subtitle: string } {
  const count = countText(memory.itemCount, false);
  if (memory.kind === "on-this-day") {
    const year = Number.parseInt(memory.startAt.slice(0, 4), 10);
    return { title: yearsAgo(Number.isNaN(year) ? 0 : now.getFullYear() - year), subtitle: `${memory.title} · ${count}` };
  }
  return { title: memory.title, subtitle: `${memory.kicker} · ${count}` };
}
