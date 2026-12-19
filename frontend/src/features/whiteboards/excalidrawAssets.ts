/**
 * @file excalidrawAssets.ts
 * @description Tells Excalidraw where its fonts live: `/excalidraw/` on this server (the build copies them there, see vite.config.ts), instead of its default, a public CDN. A self-hosted, offline-first app must not fetch fonts from a third party.
 * Why a module of its own: the variable has to be set before Excalidraw's first import is evaluated, and ES imports run in order, so the canvas imports this file first.
 *
 * Used by: WhiteboardCanvas, the template instantiation.
 */
declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

window.EXCALIDRAW_ASSET_PATH = '/excalidraw/';

export {};
