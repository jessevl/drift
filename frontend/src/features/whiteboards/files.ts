/**
 * @file files.ts
 * @description Images on a board. Excalidraw keeps them as data URLs in its `files` map; the document keeps `asset:<sha>` references instead, so the bytes are stored once as content-addressed assets (and shared with copies) and never travel inside element patches.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawFullscreen.tsx (files inside the scene snapshot)
 *
 * `storeNewFiles` runs before a save: every file Excalidraw holds that the document does not know yet is hashed and queued
 * through `addAsset`. `loadStoredFiles` runs when a board opens or a remote change brings new images: it turns references
 * back into data URLs for Excalidraw (blob URLs would not survive the canvas export used for thumbnails).
 * Used by: the whiteboard canvas.
 */
import type { BinaryFileData, BinaryFiles, DataURL } from '@excalidraw/excalidraw/types';
import { assetSha } from '@/editor/assets';
import { addAsset, resolveAssetUrl } from '@/sync/uploadQueue';
import type { StoredFile } from './scene';

type ImageMime = BinaryFileData['mimeType'];

/** Bytes of a data URL as a blob. */
async function blobOfDataUrl(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

function dataUrlOfBlob(blob: Blob): Promise<DataURL> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result) as DataURL);
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'));
    reader.readAsDataURL(blob);
  });
}

/**
 * The images in `scene` that `stored` lacks, queued as assets. Returns the stored map extended with them (the same
 * object when nothing is new). Files that cannot be read are skipped and tried again on the next save.
 */
export async function storeNewFiles(scene: BinaryFiles, stored: Record<string, StoredFile>): Promise<Record<string, StoredFile>> {
  const fresh = Object.values(scene).filter((file) => !(file.id in stored) && file.dataURL.startsWith('data:'));
  if (fresh.length === 0) return stored;
  const next = { ...stored };
  await Promise.all(
    fresh.map(async (file) => {
      try {
        const asset = await addAsset(await blobOfDataUrl(file.dataURL));
        next[file.id] = { id: file.id, mimeType: file.mimeType, created: file.created, asset };
      } catch (error) {
        console.error('[whiteboard] An image could not be stored', error);
      }
    }),
  );
  return next;
}

/**
 * Excalidraw files for the stored images whose ids are not in `have`. An image whose asset cannot be read (offline,
 * never opened on this device) is left out; the board shows a placeholder until a later call finds it.
 */
export async function loadStoredFiles(stored: Record<string, StoredFile>, have: ReadonlySet<string>): Promise<BinaryFileData[]> {
  const loaded: BinaryFileData[] = [];
  await Promise.all(
    Object.values(stored)
      .filter((file) => !have.has(file.id))
      .map(async (file) => {
        const sha = assetSha(file.asset);
        if (!sha) return;
        try {
          const url = await resolveAssetUrl(sha);
          if (!url) return;
          const response = await fetch(url);
          if (!response.ok) return;
          loaded.push({ id: file.id as BinaryFileData['id'], mimeType: file.mimeType as ImageMime, dataURL: await dataUrlOfBlob(await response.blob()), created: file.created });
        } catch {
          // Not reachable now; the next remote change or reload tries again.
        }
      }),
  );
  return loaded;
}
