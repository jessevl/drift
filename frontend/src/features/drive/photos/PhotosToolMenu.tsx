/**
 * @file PhotosToolMenu.tsx
 * @description The menu a Photos bar tool opened, under its button: Group (Years, Months, Days, All), Filter and More (New album, Save as smart album while a filter applies).
 * Used by: usePhotosTools.
 */
import type { MediaFilter } from "@/api/mediaApi";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { MenuList, type MenuEntry } from "@/items/ui/MenuList";
import type { PanelAnchor } from "@/items/ui/anchor";
import { FILTER_LABELS, FILTERS, ZOOM_LABELS, ZOOM_LEVELS, type Zoom } from "@/lib/photosZoom";
import { albumActions } from "./albumActions";

export type ToolPanel = { kind: "zoom" | "filter" | "more"; anchor: PanelAnchor };

interface MenuProps {
  panel: ToolPanel | null;
  onClose: () => void;
  zoom: Zoom;
  filter: MediaFilter;
  latest: { current: { onZoom: (zoom: Zoom) => void; onFilter: (filter: MediaFilter) => void } };
}

/** The menu a tool opened, under its button. */
export function PhotosToolMenu({ panel, onClose, zoom, filter, latest }: MenuProps) {
  if (!panel) return null;
  const close = onClose;
  if (panel.kind === "zoom") {
    const entries: MenuEntry[] = ZOOM_LEVELS.map((level) => ({
      id: level,
      label: ZOOM_LABELS[level],
      checked: zoom === level,
      onSelect: () => latest.current.onZoom(level),
    }));
    return (
      <FloatingPanel anchor={panel.anchor} onClose={close} label="Zoom level" role="menu">
        <MenuList entries={entries} onDone={close} />
      </FloatingPanel>
    );
  }
  if (panel.kind === "more") {
    const entries: MenuEntry[] = albumActions(filter).map(({ icon: Icon, ...action }) => ({ ...action, icon: <Icon className="h-4 w-4" strokeWidth={1.7} /> }));
    return (
      <FloatingPanel anchor={panel.anchor} onClose={close} label="More" role="menu">
        <MenuList entries={entries} onDone={close} />
      </FloatingPanel>
    );
  }
  const entries: MenuEntry[] = FILTERS.map((id) => ({
    id,
    label: FILTER_LABELS[id],
    checked: filter === id,
    onSelect: () => latest.current.onFilter(id),
  }));
  return (
    <FloatingPanel anchor={panel.anchor} onClose={close} label="Show" role="menu">
      <MenuList entries={entries} onDone={close} />
    </FloatingPanel>
  );
}
