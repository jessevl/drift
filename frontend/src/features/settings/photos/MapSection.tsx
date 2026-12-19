/**
 * @file MapSection.tsx
 * @description Settings › Photos, Map: the background of the map as choice rows of Frameer's settings kit, OpenStreetMap's pictures (the default; viewers' browsers load them from openstreetmap.org, which is said here) or the bundled outline map that needs no network. Everyone sees the choice; only the server owner changes it.
 * Used by: PhotosSettings.
 */
import { useState } from "react";
import { toastError, toastSuccess } from "@frameer/components";
import { ChoiceRows, Group } from "@frameer/settings";
import type { LineName } from "@frameer/icons/LineIcon";
import { savePhotosSettings, type BasemapMode } from "@/api/packsApi";
import type { PhotosData } from "./usePhotosData";

const OPTIONS: ReadonlyArray<{ id: BasemapMode; label: string; hint: string; line: LineName }> = [
  {
    id: "osm",
    label: "OpenStreetMap",
    line: "globe",
    hint: "Streets, towns and place names. Viewers' browsers load the map images from openstreetmap.org, which sees their address and the areas they look at.",
  },
  { id: "outline", label: "Outline only (offline)", line: "places", hint: "Countries and coasts from a file inside Drift. No network, nothing leaves this server." },
];

export function MapSection({ data }: { data: PhotosData }) {
  const canManage = data.settings?.canManage ?? false;
  const current = data.settings?.basemap.mode ?? "osm";
  const [saving, setSaving] = useState(false);

  const choose = async (mode: BasemapMode) => {
    if (!canManage || mode === current) return;
    setSaving(true);
    try {
      data.setSettings(await savePhotosSettings({ basemap: { mode } }));
      toastSuccess("Map saved");
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not save the map");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Group title="Map" foot={canManage ? "Map data © OpenStreetMap contributors (ODbL). The credit always shows on the map." : "Only the server owner can change the map."}>
      <ChoiceRows label="Background map" choices={OPTIONS} value={current} onChange={(mode) => void choose(mode)} disabled={!canManage || saving} />
    </Group>
  );
}
