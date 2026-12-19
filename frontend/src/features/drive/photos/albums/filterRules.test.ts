/**
 * @file filterRules.test.ts
 * @description Tests that each timeline filter becomes the smart rule that shows the same photos, and "All" becomes nothing.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import { fieldSpec } from "@/items/smartDoc";
import { rulesForFilter } from "./filterRules";

describe("rulesForFilter", () => {
  it("maps the four filters to rules", () => {
    expect(rulesForFilter("favorites")).toEqual([{ field: "starred", op: "is", value: true }]);
    expect(rulesForFilter("videos")).toEqual([{ field: "kind", op: "is", value: ["video"] }]);
    expect(rulesForFilter("screenshots")).toEqual([{ field: "screenshot", op: "is", value: true }]);
    expect(rulesForFilter("places")).toEqual([{ field: "place", op: "any" }]);
  });

  it("has nothing to save for All", () => {
    expect(rulesForFilter("all")).toBeNull();
  });

  it("only uses fields and operators the rule catalog knows, for photos", () => {
    for (const filter of ["favorites", "videos", "screenshots", "places"] as const) {
      for (const rule of rulesForFilter(filter) ?? []) {
        const field = fieldSpec(rule.field);
        expect(field?.applies).toContain("photo");
        expect(field?.ops.map((op) => op.id)).toContain(rule.op);
      }
    }
  });
});
