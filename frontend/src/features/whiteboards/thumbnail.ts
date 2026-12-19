/**
 * @file thumbnail.ts
 * @description Renders a board to a small PNG with Excalidraw's `exportToBlob` and sends it to the server, which makes it the item's thumbnail (cards on the Whiteboards page, the side panel's preview). Runs after the user stops editing for a while, so it never competes with drawing.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawFullscreen.tsx (generateThumbnailBlob, saveThumbnail)
 *
 * It is `PUT /api/items/{id}/thumbnail`
 * and the server replaces the previous picture. Failures are ignored: a board without a fresh thumbnail only shows an
 * older one, and the next edit tries again.
 * Used by: the whiteboard canvas.
 */
import { exportToBlob } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { putThumbnail } from '@/api/itemsApi';

/** The longest side of the picture at 1x; the server derives the 256 px list size from it. */
const MAX_SIDE = 600;

/** Space around the drawing, so a card does not crop right at its strokes. */
const PADDING = 24;

/** A PNG of the drawn elements on white (the light theme, whatever the viewer's theme), or null for an empty board. */
async function renderThumbnail(elements: readonly ExcalidrawElement[], files: BinaryFiles): Promise<Blob | null> {
  const drawn = elements.filter((element) => !element.isDeleted);
  if (drawn.length === 0) return null;
  return exportToBlob({
    elements: drawn,
    files,
    mimeType: 'image/png',
    maxWidthOrHeight: MAX_SIDE,
    exportPadding: PADDING,
    appState: { exportBackground: true, viewBackgroundColor: '#ffffff', exportWithDarkMode: false },
  });
}

/** Renders and uploads the thumbnail of a board. Never throws. */
export async function updateThumbnail(itemId: string, elements: readonly ExcalidrawElement[], files: BinaryFiles): Promise<void> {
  try {
    const png = await renderThumbnail(elements, files);
    if (png) await putThumbnail(itemId, png);
  } catch (error) {
    console.warn('[whiteboard] The thumbnail was not updated', error);
  }
}
