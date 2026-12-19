/**
 * @file PhotosToolMenu.tsx
 * @description The menu a Photos bar tool opened, under its button: Group (Years, Months, Days, All), Photo size (the phone's More menu runs it), Filter and More (New album, Save as smart album while a filter applies).
 * Used by: usePhotosTools.
 */
import type { MediaFilter } from "@/api/mediaApi";
import { WandSparkles } from "@/items/icons/lucide";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { MenuList, type MenuEntry } from "@/items/ui/MenuList";
import type { PanelAnchor } from "@/items/ui/anchor";
import { useNewAlbumStore } from "@/stores/newAlbumStore";
import { FILTER_LABELS, FILTERS, ZOOM_LABELS, ZOOM_LEVELS, type Zoom } from "@/lib/photosZoom";
import { SIZE_LABELS, isSize, type PhotoSize } from "@/lib/photosSize";
import { rulesForFilter } from "./albums/filterRules";

export type ToolPanel = { kind: "zoom" | "size" | "filter" | "more"; anchor: PanelAnchor };

interface MenuProps {
  panel: ToolPanel | null;
  onClose: () => void;
  zoom: Zoom;
  size: PhotoSize;
  filter: MediaFilter;
  latest: { current: { onZoom: (zoom: Zoom) => void; onSize: (size: PhotoSize) => void; onFilter: (filter: MediaFilter) => void } };
}

/** The menu a tool opened, under its button. */
export function PhotosToolMenu({ panel, onClose, zoom, size, filter, latest }: MenuProps) {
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
  if (panel.kind === "size") {
    const entries: MenuEntry[] = SIZE_LABELS.map((label, step) => ({
      id: `size-${step}`,
      label,
      checked: size === step,
      onSelect: () => {
        if (isSize(step)) latest.current.onSize(step);
      },
    }));
    return (
      <FloatingPanel anchor={panel.anchor} onClose={close} label="Photo size" role="menu">
        <MenuList entries={entries} onDone={close} />
      </FloatingPanel>
    );
  }
  if (panel.kind === "more") {
    // A filter that applies can be kept as a smart album: the same photos, and it keeps filling.
    const rules = rulesForFilter(filter);
    const entries: MenuEntry[] = [
      {
        id: "new-album",
        label: "New album",
        onSelect: () => useNewAlbumStore.getState().show("album"),
      },
    ];
    if (rules) {
      entries.push({
        id: "save-smart-album",
        label: "Save as smart album",
        icon: <WandSparkles className="h-4 w-4" strokeWidth={1.7} />,
        onSelect: () => useNewAlbumStore.getState().show("smart", { name: FILTER_LABELS[filter], rules }),
      });
    }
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
