/**
 * @file useAlbumFigures.ts
 * @description The album's own figures (photos, videos, bytes; capped like the counts) for its header status line: one `GET /api/albums/counts?ids=` request, repeated when the loaded photos change (an edit, a trash, a restore), so the line stays exact. Null until the first answer or when it fails; the caller then falls back to counting what is loaded.
 * Used by: AlbumView, AlbumStrip, the Info panel.
 */
import { useEffect, useState } from "react";
import { fetchAlbumCounts, type AlbumCount } from "@/api/albumsApi";

export function useAlbumFigures(workspace: string | undefined, id: string, refreshKey: string): AlbumCount | null {
  const [figures, setFigures] = useState<{ id: string; value: AlbumCount } | null>(null);
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    fetchAlbumCounts(workspace, [id]).then(
      (counts) => {
        const value = counts[id];
        if (live && value) setFigures({ id, value });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [workspace, id, refreshKey]);
  return figures?.id === id ? figures.value : null;
}
