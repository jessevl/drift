/**
 * @file instantiate.ts
 * @description Turns a template's skeletons into the document of a new board: Excalidraw expands them to full elements (ids, seeds, bound arrows, label text), then `restoreElements` gives them their z-order indices. Loaded on demand, because it needs Excalidraw, which the Whiteboards page itself does not.
 *
 * Text is measured while expanding, with the font the text names. Excalidraw loads a font only when something draws
 * with it, so the first expansion on a page would measure with a fallback font and give text boxes that are too
 * narrow. A throw-away export of the first pass loads the fonts; the second pass measures correctly.
 * Used by: the Whiteboards page (when a template is chosen).
 */
import '../excalidrawAssets';
import { convertToExcalidrawElements, exportToCanvas, restoreElements } from '@excalidraw/excalidraw';
import { boardDocument } from '../scene';
import type { WhiteboardTemplate } from './index';

function expand(template: WhiteboardTemplate) {
  // JSON interop: the skeleton files are plain objects; Excalidraw checks them while expanding.
  return convertToExcalidrawElements(template.skeleton as unknown as Parameters<typeof convertToExcalidrawElements>[0]);
}

/** The document for a new board made from the template. */
export async function documentForTemplate(template: WhiteboardTemplate): Promise<Record<string, unknown>> {
  const first = expand(template);
  if (first.length === 0) return boardDocument([], {});
  try {
    await exportToCanvas({ elements: first, appState: {}, files: {} });
  } catch (error) {
    console.warn('[whiteboard] The fonts could not be preloaded; text boxes may be too narrow', error);
  }
  return boardDocument(restoreElements(expand(template), null), {});
}
