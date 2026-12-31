/**
 * @file albumActions.ts
 * @description The album actions Photos offers for what it shows: a new album, and, while a filter applies that a smart album can hold, keeping it as one (the same photos, and it keeps filling).
 * Used by: PhotosToolMenu (the bar's More) and usePhotosTools (the phone's More).
 */
import type { MediaFilter } from "@/api/mediaApi";
import { Plus, WandSparkles, type LucideIcon } from "@/items/icons/lucide";
import { FILTER_LABELS } from "@/lib/photosZoom";
import { useNewAlbumStore } from "@/stores/newAlbumStore";
import { rulesForFilter } from "./albums/filterRules";

export interface AlbumAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

export function albumActions(filter: MediaFilter): AlbumAction[] {
  const rules = rulesForFilter(filter);
  return [
    { id: "new-album", label: "New album", icon: Plus, onSelect: () => useNewAlbumStore.getState().show("album") },
    ...(rules
      ? [{ id: "save-smart-album", label: "Save as smart album", icon: WandSparkles, onSelect: () => useNewAlbumStore.getState().show("smart", { name: FILTER_LABELS[filter], rules }) }]
      : []),
  ];
}
