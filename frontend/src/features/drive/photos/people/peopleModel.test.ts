/**
 * @file peopleModel.test.ts
 * @description Tests the person page's month groups and the titles of people and of the review question.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import type { Item } from "@/items/types";
import { groupByMonth, personTitle, reviewQuestion } from "./peopleModel";

const photo = (id: string, takenLocal: string) => ({ id, takenAt: takenLocal, takenLocal }) as unknown as Item;

describe("peopleModel", () => {
  it("groups photos by month in their order", () => {
    const groups = groupByMonth([photo("a", "2026-08-02 10:00:00.000Z"), photo("b", "2026-08-01 09:00:00.000Z"), photo("c", "2026-06-30 23:00:00.000Z")], "en-GB");
    expect(groups.map((g) => [g.month, g.items.map((i) => i.id)])).toEqual([
      ["2026-08", ["a", "b"]],
      ["2026-06", ["c"]],
    ]);
    expect(groups[0]?.label).toBe("August 2026");
  });

  it("names people and unnamed groups", () => {
    expect(personTitle({ name: "Ana" })).toBe("Ana");
    expect(personTitle({ name: "" })).toBe("Unnamed person");
    expect(reviewQuestion({ name: "Ana" })).toBe("Is this Ana?");
    expect(reviewQuestion({ name: "" })).toBe("Is this the same person?");
  });
});
