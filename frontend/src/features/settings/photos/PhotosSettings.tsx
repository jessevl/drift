/**
 * @file PhotosSettings.tsx
 * @description Settings › Photos, on Frameer's settings kit: the figures first (photos and videos in the workspace with their size, faces found and how far the analysis is, the folders Photos shows), then three groups in this order: Folders in Photos, Place names and Map. People and faces is in Settings › Compass, since Compass finds the faces. The time zone lives in Settings › Profile.
 * Used by: the settings page (Photos).
 */
import { useEffect, useState } from "react";
import { StatTile, StatTiles } from "@frameer/settings";
import { fetchStorage, type StorageReport } from "@/api/storageApi";
import { formatBytes } from "@/lib/format";
import { useFacesStore } from "@/stores/facesStore";
import { usePhotoFoldersStore } from "@/stores/photoFoldersStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { MapSection } from "./MapSection";
import { PhotoFoldersSection } from "./PhotoFoldersSection";
import { PlaceNamesSection } from "./PlaceNamesSection";
import { usePhotosData } from "./usePhotosData";

/** The photos, videos, faces and folders in numbers; the storage report gives the first two, the People settings the faces. */
function PhotoFigures() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const faces = useFacesStore((s) => (s.workspace === workspace ? s.settings : null));
  const folders = usePhotoFoldersStore((s) => (s.workspace === workspace && s.loaded ? s.folders.length : null));
  const [report, setReport] = useState<{ workspace: string; report: StorageReport } | null>(null);
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    fetchStorage(workspace).then((value) => live && setReport({ workspace, report: value }), () => undefined);
    return () => {
      live = false;
    };
  }, [workspace]);
  const kinds = report?.workspace === workspace ? report.report.breakdown : [];
  const of = (kind: string) => kinds.find((k) => k.kind === kind) ?? { count: 0, bytes: 0 };
  const images = of("images");
  const video = of("video");
  const status = faces?.enabled ? faces.status : undefined;
  return (
    <StatTiles label="Photos in numbers" columns={4}>
      <StatTile line="photos" label="Photos" value={images.count.toLocaleString()} hint={formatBytes(images.bytes)} testId="stat-photos" />
      <StatTile line="videos" label="Videos" value={video.count.toLocaleString()} hint={formatBytes(video.bytes)} testId="stat-videos" />
      <StatTile line="people" label="Faces found" value={status ? status.faces.toLocaleString() : "–"} hint={status ? `${status.analysed.toLocaleString()} of ${status.total.toLocaleString()} analysed` : "People is off"} testId="stat-faces" />
      <StatTile line="folder" label="Folders" value={folders === null ? "–" : folders.toLocaleString()} hint="Shown in Photos" testId="stat-folders" />
    </StatTiles>
  );
}

export function PhotosSettings() {
  const data = usePhotosData();
  return (
    <div className="flex flex-col gap-6">
      <PhotoFigures />
      <PhotoFoldersSection />
      <PlaceNamesSection data={data} />
      <MapSection data={data} />
    </div>
  );
}
