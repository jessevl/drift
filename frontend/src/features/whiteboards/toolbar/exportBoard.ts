/**
 * @file exportBoard.ts
 * @description Exports a board as a PNG or SVG download, or copies it as a PNG, with Excalidraw's own exporters. The picture is always drawn in the light theme, with or without the white background, at 1x, 2x or 3x.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawFullscreen.tsx (generateThumbnailBlob)
 *
 * Used by: the right group's Export menu.
 */
import { exportToBlob, exportToSvg } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

export interface ExportOptions {
  background: boolean;
  scale: 1 | 2 | 3;
  /** The file name without its extension. */
  name: string;
}

const PADDING = 24;

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function sceneOf(api: ExcalidrawImperativeAPI, options: ExportOptions) {
  return {
    elements: api.getSceneElements(),
    files: api.getFiles(),
    appState: { exportBackground: options.background, viewBackgroundColor: '#ffffff', exportWithDarkMode: false, exportScale: options.scale },
    exportPadding: PADDING,
  };
}

/** Whether there is anything to export. */
export const hasDrawing = (api: ExcalidrawImperativeAPI): boolean => api.getSceneElements().length > 0;

export async function exportPng(api: ExcalidrawImperativeAPI, options: ExportOptions): Promise<void> {
  const blob = await exportToBlob({ ...sceneOf(api, options), mimeType: 'image/png' });
  download(blob, `${options.name}.png`);
}

export async function exportSvg(api: ExcalidrawImperativeAPI, options: ExportOptions): Promise<void> {
  const svg = await exportToSvg(sceneOf(api, options));
  download(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }), `${options.name}.svg`);
}

export async function copyPng(api: ExcalidrawImperativeAPI, options: ExportOptions): Promise<void> {
  const blob = await exportToBlob({ ...sceneOf(api, options), mimeType: 'image/png' });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}
