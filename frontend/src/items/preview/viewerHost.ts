/**
 * @file viewerHost.ts
 * @description What Quick Look offers the viewer it shows: a place in its header for the viewer's tools (a photo's zoom and rotate), and a way to tell Quick Look the photo's true scale at fit, so its keys (+, −, 0, 1, Z) step in real pixels. Outside Quick Look (the public share page) there is no host, and the viewer keeps its tools in a pill under the picture.
 * Used by: QuickLook (provides it) and ImageViewer.
 */
import { createContext, useContext } from 'react';

export interface ViewerHost {
  /** The element in the header the viewer's tools are portalled into; null until it is mounted. */
  tools: HTMLElement | null;
  /** The shown photo's true scale at fit (screen pixels per original pixel), or null when it has none (yet). */
  setFitScale: (scale: number | null) => void;
}

export const ViewerHostContext = createContext<ViewerHost | null>(null);

export const useViewerHost = (): ViewerHost | null => useContext(ViewerHostContext);
