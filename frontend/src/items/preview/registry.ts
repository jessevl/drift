/**
 * @file registry.ts
 * @description The preview registry: which viewer shows a file, chosen by extension and MIME type, and the props every viewer takes. Each viewer is its own lazily loaded chunk, so a library (pdf.js, CodeMirror, SheetJS, docx-preview) is downloaded only when a file that needs it is opened.
 * Used by: the side panel's file preview, Quick Look and the file view.
 *
 * Every viewer has a compact mode (the side panel: a small, quiet picture) and a full mode (Quick Look and the file view).
 */
import { preloadable, type Preloadable } from './preloadable';
import type { Item } from '@/items/types';
import type { FileSource } from './useFileSource';
import { viewerIdFor, type ViewerId } from './viewerIds';

export type ViewerMode = 'compact' | 'full';

export interface ViewerProps {
  item: Item;
  source: FileSource;
  mode: ViewerMode;
  /** 1 is "fit"; the Quick Look tools and the keyboard change it for viewers that zoom. */
  zoom: number;
  onZoomChange: (zoom: number) => void;
}

type LazyViewer = Preloadable<ViewerProps>;


/** How wide Quick Look makes the pane around a viewer: `fit` has no pane (the picture or video is its own, sized to what fits), `reading` is a text column, `wide` a page-like pane. */
export type ViewerLayout = 'fit' | 'reading' | 'wide' | 'model';

/** Where a file's thumbnail comes from (informational: the server job and the client uploads decide). `none` falls back to the glyph. */
export type ThumbnailKind = 'server' | 'embedded' | 'cover' | 'client' | 'none';

export interface ViewerDef {
  id: ViewerId;
  layout: ViewerLayout;
  thumbnailKind: ThumbnailKind;
  /** Whether the zoom tools apply. */
  zoomable: boolean;
  Viewer: LazyViewer;
}

const viewers: Readonly<Record<ViewerId, ViewerDef>> = {
  image: { id: 'image', thumbnailKind: 'server', layout: 'fit', zoomable: true, Viewer: preloadable(() => import('./viewers/ImageViewer').then((m) => m.ImageViewer)) },
  pdf: { id: 'pdf', thumbnailKind: 'server', layout: 'wide', zoomable: true, Viewer: preloadable(() => import('./viewers/PdfPagesViewer').then((m) => m.PdfPagesViewer)) },
  media: { id: 'media', thumbnailKind: 'client', layout: 'fit', zoomable: false, Viewer: preloadable(() => import('./viewers/MediaViewer').then((m) => m.MediaViewer)) },
  audio: { id: 'audio', thumbnailKind: 'cover', layout: 'fit', zoomable: false, Viewer: preloadable(() => import('./viewers/AudioViewer').then((m) => m.AudioViewer)) },
  text: { id: 'text', thumbnailKind: 'none', layout: 'reading', zoomable: false, Viewer: preloadable(() => import('./viewers/TextViewer').then((m) => m.TextViewer)) },
  markdown: { id: 'markdown', thumbnailKind: 'none', layout: 'reading', zoomable: false, Viewer: preloadable(() => import('./viewers/MarkdownViewer').then((m) => m.MarkdownViewer)) },
  sheet: { id: 'sheet', thumbnailKind: 'embedded', layout: 'wide', zoomable: false, Viewer: preloadable(() => import('./viewers/SheetViewer').then((m) => m.SheetViewer)) },
  docx: { id: 'docx', thumbnailKind: 'embedded', layout: 'wide', zoomable: false, Viewer: preloadable(() => import('./viewers/DocxViewer').then((m) => m.DocxViewer)) },
  odt: { id: 'odt', thumbnailKind: 'embedded', layout: 'wide', zoomable: false, Viewer: preloadable(() => import('./viewers/OdtViewer').then((m) => m.OdtViewer)) },
  slides: { id: 'slides', thumbnailKind: 'embedded', layout: 'wide', zoomable: false, Viewer: preloadable(() => import('./viewers/SlidesViewer').then((m) => m.SlidesViewer)) },
  model3d: { id: 'model3d', thumbnailKind: 'client', layout: 'model', zoomable: false, Viewer: preloadable(() => import('./viewers/Model3dViewer').then((m) => m.Model3dViewer)) },
  epub: { id: 'epub', thumbnailKind: 'cover', layout: 'wide', zoomable: false, Viewer: preloadable(() => import('./viewers/EpubViewer').then((m) => m.EpubViewer)) },
  archive: { id: 'archive', thumbnailKind: 'none', layout: 'reading', zoomable: false, Viewer: preloadable(() => import('./viewers/ArchiveViewer').then((m) => m.ArchiveViewer)) },
  comic: { id: 'comic', thumbnailKind: 'none', layout: 'wide', zoomable: true, Viewer: preloadable(() => import('./viewers/ComicViewer').then((m) => m.ComicViewer)) },
};

/** The viewer for a file, or null when none shows it. */
export function viewerFor(file: { name: string; mime: string }): ViewerDef | null {
  const id = viewerIdFor(file);
  return id ? viewers[id] : null;
}
