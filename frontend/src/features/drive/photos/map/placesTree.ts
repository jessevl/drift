/**
 * @file placesTree.ts
 * @description The Places list as flat rows: countries, with their regions and cities under the ones that are open, a search that opens every branch holding a match, and the expanded set's toggling. Rows carry the depth and the ARIA level the list draws.
 * Used by: PlacesList, PlacePicker.
 */
import type { PlaceNode } from "@/api/mapApi";

export interface PlaceRow {
  node: PlaceNode;
  depth: number;
  expandable: boolean;
  expanded: boolean;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Whether a node or anything under it matches the search text. */
function matches(node: PlaceNode, needle: string): boolean {
  return fold(node.label).includes(needle) || (node.children ?? []).some((child) => matches(child, needle));
}

/** The rows to draw. With a search, a branch holding a match is open and a branch without one is hidden. */
export function placeRows(nodes: readonly PlaceNode[], expanded: ReadonlySet<string>, search: string): PlaceRow[] {
  const needle = fold(search.trim());
  const rows: PlaceRow[] = [];
  const walk = (list: readonly PlaceNode[], depth: number) => {
    for (const node of list) {
      if (needle && !matches(node, needle)) continue;
      const children = node.children ?? [];
      const open = needle ? children.some((c) => matches(c, needle)) : expanded.has(node.key);
      rows.push({ node, depth, expandable: children.length > 0, expanded: open });
      if (open) walk(children, depth + 1);
    }
  };
  walk(nodes, 0);
  return rows;
}

export function toggled(expanded: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(expanded);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

export interface PlaceHit {
  node: PlaceNode;
  /** The places above it, nearest last ("Portugal" for Lisbon). */
  context: string[];
}

/** The places whose own name contains the text, best first (names that start with it, then larger places), at most `limit`. */
export function searchPlaces(nodes: readonly PlaceNode[], text: string, limit = 6): PlaceHit[] {
  const needle = fold(text.trim());
  if (!needle) return [];
  const hits: (PlaceHit & { starts: boolean })[] = [];
  const walk = (list: readonly PlaceNode[], context: string[]) => {
    for (const node of list) {
      const name = fold(node.label);
      if (name.includes(needle)) hits.push({ node, context, starts: name.startsWith(needle) });
      walk(node.children ?? [], [...context, node.label]);
    }
  };
  walk(nodes, []);
  hits.sort((a, b) => Number(b.starts) - Number(a.starts) || b.node.count - a.node.count);
  return hits.slice(0, limit).map(({ node, context }) => ({ node, context }));
}
