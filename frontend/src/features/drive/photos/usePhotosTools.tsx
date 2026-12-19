/**
 * @file usePhotosTools.tsx
 * @description Puts the Photos controls in the docked bar's tools: a Photo size slider drawn with tile glyphs (five steps; it scales the tiles and cards), a Group pill that names the level (Years, Months, Days, All) and opens its menu, Filter and Select pills (Filter has a coral dot while one applies) and More, which holds the sparkle actions (Save as smart album, New album). Albums are reached from the pane, so there is no Timeline | Albums switch and no favorites star; Favorites is a Filter choice and a pane row. Filter and More open menus under their buttons; on a phone the same tools sit in the More menu, where the slider's `onClick` opens a Photo size menu, and the slider and Group pill are also drawn under the large title (PhotoSizeControl).
 *
 * `usePhotosTools` registers the tools for as long as the view is mounted and returns the open menu, which the view renders, and `openGroup`, which the phone's Group pill (PhotoSizeControl) opens the Group menu with.
 * The handlers are read through a ref: they change with the scroll position and the loaded window, and a registration that followed them replaced the tools (and re-rendered the whole shell) on every page that arrived while the view opened.
 * Used by: PhotosView.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DriftFilter, DriftMore, DriftSelect, Layers, Search, ZoomIn } from "@/items/icons/lucide";
import type { MediaFilter } from "@/api/mediaApi";
import type { PanelAnchor } from "@/items/ui/anchor";
import { ZOOM_LABELS, type Zoom } from "@/lib/photosZoom";
import { SIZE_STEPS, isSize, type PhotoSize } from "@/lib/photosSize";
import { PhotosToolMenu, type ToolPanel } from "./PhotosToolMenu";
import { useStageTools, type StageTool } from "@frameer/shell/stageTools";

interface PhotosToolsOptions {
  zoom: Zoom;
  onZoom: (zoom: Zoom) => void;
  size: PhotoSize;
  onSize: (size: PhotoSize) => void;
  filter: MediaFilter;
  onFilter: (filter: MediaFilter) => void;
  selecting: boolean;
  onToggleSelect: () => void;
  /** Opens Photos' search field. */
  onSearch: () => void;
  searching: boolean;
  /** Off while the view only sits behind Quick Look, which leaves the bar to the page in front. */
  enabled: boolean;
}

type Panel = ToolPanel;

export function usePhotosTools({
  zoom,
  onZoom,
  size,
  onSize,
  filter,
  onFilter,
  selecting,
  onToggleSelect,
  onSearch,
  searching,
  enabled,
}: PhotosToolsOptions): { menu: ReactNode; openGroup: (anchor: PanelAnchor) => void } {
  const [panel, setPanel] = useState<Panel | null>(null);
  const open = panel?.kind;
  const latest = useRef({ onZoom, onSize, onFilter, onToggleSelect, onSearch });
  useEffect(() => {
    latest.current = { onZoom, onSize, onFilter, onToggleSelect, onSearch };
  });

  const tools = useMemo<StageTool[]>(
    () => [
      {
        id: "size",
        label: "Photo size",
        icon: ZoomIn,
        // Small previews on the left, large on the right. A phone's More menu runs `onClick` instead: a menu of the steps.
        slider: {
          steps: SIZE_STEPS,
          value: size,
          onChange: (value) => {
            if (isSize(value)) latest.current.onSize(value);
          },
        },
        active: open === "size",
        onClick: (anchor) => setPanel({ kind: "size", anchor }),
      },
      {
        id: "zoom",
        label: "Group",
        icon: Layers,
        pill: true,
        value: ZOOM_LABELS[zoom],
        active: open === "zoom",
        onClick: (anchor) => setPanel({ kind: "zoom", anchor }),
      },
      {
        id: "filter",
        label: "Filter",
        icon: DriftFilter,
        pill: true,
        pillIcon: true,
        active: open === "filter",
        dot: filter !== "all",
        onClick: (anchor) => setPanel({ kind: "filter", anchor }),
      },
      {
        id: "search",
        label: "Search",
        icon: Search,
        active: searching,
        onClick: () => latest.current.onSearch(),
      },
      {
        id: "select",
        label: "Select",
        icon: DriftSelect,
        pill: true,
        pillIcon: true,
        active: selecting,
        onClick: () => latest.current.onToggleSelect(),
      },
      {
        id: "more",
        label: "More",
        icon: DriftMore,
        active: open === "more",
        onClick: (anchor) => setPanel({ kind: "more", anchor }),
      },
    ],
    [open, filter, selecting, zoom, size, searching],
  );
  useStageTools(enabled ? tools : null);
  const openGroup = useCallback((anchor: PanelAnchor) => setPanel({ kind: "zoom", anchor }), []);
  return { menu: <PhotosToolMenu panel={panel} onClose={() => setPanel(null)} zoom={zoom} size={size} filter={filter} latest={latest} />, openGroup };
}
