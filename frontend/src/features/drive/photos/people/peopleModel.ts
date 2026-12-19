/**
 * @file peopleModel.ts
 * @description Pure helpers of the person page and the review queue: a person's photos grouped by the month they were taken, the title of a person (or of an unnamed group), and the review question.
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

export const personTitle = (person: Pick<FacePerson, "name">): string => person.name || "Unnamed person";

export const reviewQuestion = (person: Pick<FacePerson, "name">): string => (person.name ? `Is this ${person.name}?` : "Is this the same person?");
