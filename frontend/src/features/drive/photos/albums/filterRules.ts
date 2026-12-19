/**
 * @file filterRules.ts
 * @description The timeline's filters (Favorites, Videos, Screenshots, Places) as smart rules, for "Save as smart album". The album then shows exactly what the filter showed, and keeps filling as photos arrive.
 * Used by: usePhotosTools, tests.
 */
import type { MediaFilter } from "@/api/mediaApi";
import type { SmartRule } from "@/items/smartDoc";

/** The rule a filter stands for, or null for "All" (nothing to save). */
export function rulesForFilter(filter: MediaFilter): SmartRule[] | null {
  switch (filter) {
    case "favorites":
      return [{ field: "starred", op: "is", value: true }];
    case "videos":
      return [{ field: "kind", op: "is", value: ["video"] }];
    case "screenshots":
      return [{ field: "screenshot", op: "is", value: true }];
    case "places":
      return [{ field: "place", op: "any" }];
    default:
      return null;
  }
}
