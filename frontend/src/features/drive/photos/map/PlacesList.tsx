/**
 * @file PlacesList.tsx
 * @description The full Places list, shown in the overlay the Places button opens: the countries, regions and cities that hold photos, each with its count. It is the keyboard and screen-reader route to the same photos as the markers: every row is a real button (the chevron opens a branch, the name shows that place on the map and lists its photos).
 * Used by: MapPage.
 */
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "@/items/icons/lucide";
import type { PlaceNode } from "@/api/mapApi";
import { placeRows, toggled } from "./placesTree";

export function PlacesList({
  places,
  currentKey,
  onChoose,
}: {
  /** Null until the first answer. */
  places: readonly PlaceNode[] | null;
  currentKey: string | null;
  onChoose: (node: PlaceNode) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const rows = useMemo(() => placeRows(places ?? [], expanded, ""), [places, expanded]);

  return (
    <aside aria-label="Places list" className="flex min-h-0 flex-col gap-2.5 px-3 py-3.5">
      <ul aria-label="Places" className="m-0 flex min-h-0 flex-1 list-none flex-col gap-px overflow-y-auto p-0">
        {places === null ? <li className="px-2 py-1.5 text-[13px] text-[var(--ink-2)]">Loading…</li> : null}
        {places !== null && rows.length === 0 ? (
          <li className="px-2 py-1.5 text-[13px] text-[var(--ink-2)]">No named places yet.</li>
        ) : null}
        {rows.map(({ node, depth, expandable, expanded: open }) => {
          const current = currentKey === node.key;
          return (
            <li
              key={node.key}
              style={{ paddingLeft: depth * 18 }}
              className="flex items-center"
            >
              {expandable ? (
                <button
                  type="button"
                  aria-label={`${open ? "Collapse" : "Expand"} ${node.label}`}
                  aria-expanded={open}
                  onClick={() => setExpanded((set) => toggled(set, node.key))}
                  className="flex h-7 w-6 flex-none cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                  {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
              ) : (
                <span aria-hidden="true" className="w-6 flex-none" />
              )}
              <button
                type="button"
                data-testid="place-row"
                aria-current={current ? "true" : undefined}
                onClick={() => onChoose(node)}
                className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[10px] border-0 px-2 py-1.5 text-left text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  current ? "bg-[var(--coral-soft)] font-medium text-[var(--coral-ink)]" : "bg-transparent text-[var(--ink)] hover:bg-[var(--hover)]"
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{node.label}</span>
                <span className="font-mono text-xs tabular-nums text-[var(--ink-2)]">{node.count.toLocaleString()}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
