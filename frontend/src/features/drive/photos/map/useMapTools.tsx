/**
 * @file useMapTools.tsx
 * @description The map's controls in the docked bar: a Year pill (All years, the newest years with photos, Earlier) and a Filter pill (All, Favorites, Videos), each with a coral dot while one applies, and, while photos wait for a position chosen on the map, a "Set location…" pill that says how many. The menus open under their buttons.
 * Used by: MapPage.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, DriftFilter } from "@/items/icons/lucide";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { MenuList, type MenuEntry } from "@/items/ui/MenuList";
import type { PanelAnchor } from "@/items/ui/anchor";
import { useStageTools, type StageTool } from "@frameer/shell/stageTools";
import type { MapFilter } from "./mapSearch";

export interface YearChoices {
  years: readonly number[];
  earlier: boolean;
  value: string | undefined;
  onChange: (year: string | undefined) => void;
}

const CHOICES: ReadonlyArray<{ id: MapFilter | "all"; label: string }> = [
  { id: "all", label: "All photos" },
  { id: "favorites", label: "Favorites" },
  { id: "videos", label: "Videos" },
];

type Menu = { kind: "filter" | "year"; anchor: PanelAnchor };

export function useMapTools({
  filter,
  onFilter,
  year,
  waiting,
  onSetLocation,
}: {
  filter: MapFilter | undefined;
  onFilter: (filter: MapFilter | undefined) => void;
  year: YearChoices;
  waiting: number;
  onSetLocation: () => void;
}): ReactNode {
  const [menu, setMenu] = useState<Menu | null>(null);
  const latest = useRef({ onFilter, onSetLocation, year });
  useEffect(() => {
    latest.current = { onFilter, onSetLocation, year };
  });
  const tools = useMemo<StageTool[]>(
    () => [
      { id: "year", label: "Year", icon: CalendarDays, pill: true, pillIcon: true, active: menu?.kind === "year", dot: year.value !== undefined, onClick: (anchor) => setMenu({ kind: "year", anchor }) },
      { id: "filter", label: "Filter", icon: DriftFilter, pill: true, pillIcon: true, active: menu?.kind === "filter", dot: filter !== undefined, onClick: (anchor) => setMenu({ kind: "filter", anchor }) },
      ...(waiting > 0
        ? [{ id: "set-location", label: waiting === 1 ? "Set location…" : `Set location (${waiting.toLocaleString()})…`, pill: true, onClick: () => latest.current.onSetLocation() }]
        : []),
    ],
    [menu, filter, year.value, waiting],
  );
  useStageTools(tools);

  if (!menu) return null;
  const close = () => setMenu(null);
  const entries: MenuEntry[] =
    menu.kind === "filter"
      ? CHOICES.map((choice) => ({
          id: choice.id,
          label: choice.label,
          checked: (filter ?? "all") === choice.id,
          onSelect: () => latest.current.onFilter(choice.id === "all" ? undefined : choice.id),
        }))
      : [
          { id: "all-years", label: "All years", checked: year.value === undefined, onSelect: () => latest.current.year.onChange(undefined) },
          ...year.years.map((y) => ({ id: String(y), label: String(y), checked: year.value === String(y), onSelect: () => latest.current.year.onChange(String(y)) })),
          ...(year.earlier ? [{ id: "earlier", label: "Earlier", checked: year.value === "earlier", onSelect: () => latest.current.year.onChange("earlier") }] : []),
        ];
  return (
    <FloatingPanel anchor={menu.anchor} onClose={close} label={menu.kind === "filter" ? "Show" : "Year"} role="menu">
      <MenuList entries={entries} onDone={close} />
    </FloatingPanel>
  );
}
