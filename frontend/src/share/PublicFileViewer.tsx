/**
 * @file PublicFileViewer.tsx
 * @description Shows one shared file with the app's own viewers (images, PDF, audio and video, text, Markdown, spreadsheets, Word documents), reading the bytes from the link's public endpoint; anything else, and archives and comics, get a card with a Download button. Viewers are separate lazy chunks, so a link to a text file never loads pdf.js.
 * Used by: the share page (file view) and the public Quick Look.
 *
 * It uses the preview registry's pure half (`viewerIds`) and its own table of the viewers a public page offers, so the
 * archive and comic viewers, which call the signed-in API, are not part of this bundle.
 */
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { Download } from '@/items/icons/lucide';
import { PlainItemGlyph } from '@/items/PlainItemGlyph';
import type { FileSource } from '@/items/preview/useFileSource';
import type { ViewerProps } from '@/items/preview/registry';
import { viewerIdFor, type ViewerId } from '@/items/preview/viewerIds';
import { ViewerLoading, ViewerMessage } from '@/items/preview/viewers/shared';
import { ItemName } from '@/items/ui/ItemName';
import { formatBytes } from '@/lib/format';
import { toViewerItem } from './viewerItem';
import { fetchSource, urls, type FileSourceInfo, type PublicItem } from './publicApi';

type LazyViewer = LazyExoticComponent<ComponentType<ViewerProps>>;

const VIEWERS: Partial<Record<ViewerId, LazyViewer>> = {
  image: lazy(() => import('@/items/preview/viewers/ImageViewer').then((m) => ({ default: m.ImageViewer }))),
  pdf: lazy(() => import('@/items/preview/viewers/PdfPagesViewer').then((m) => ({ default: m.PdfPagesViewer }))),
  media: lazy(() => import('@/items/preview/viewers/MediaViewer').then((m) => ({ default: m.MediaViewer }))),
  audio: lazy(() => import('@/items/preview/viewers/AudioViewer').then((m) => ({ default: m.AudioViewer }))),
  model3d: lazy(() => import('@/items/preview/viewers/Model3dViewer').then((m) => ({ default: m.Model3dViewer }))),
  epub: lazy(() => import('@/items/preview/viewers/EpubViewer').then((m) => ({ default: m.EpubViewer }))),
  text: lazy(() => import('@/items/preview/viewers/TextViewer').then((m) => ({ default: m.TextViewer }))),
  markdown: lazy(() => import('@/items/preview/viewers/MarkdownViewer').then((m) => ({ default: m.MarkdownViewer }))),
  sheet: lazy(() => import('@/items/preview/viewers/SheetViewer').then((m) => ({ default: m.SheetViewer }))),
  docx: lazy(() => import('@/items/preview/viewers/DocxViewer').then((m) => ({ default: m.DocxViewer }))),
};

function sourceOf(token: string, id: string, info: FileSourceInfo): FileSource {
  return {
    sha: '',
    mime: info.mime,
    size: info.size,
    name: info.name,
    version: info.version,
    thumbs: info.thumbs,
    url: urls.content(token, id),
    downloadUrl: urls.download(token, id),
    variantUrl: (size) => (info.thumbs[size] ? urls.content(token, id, size) : null),
    token: '',
  };
}

interface Props {
  token: string;
  item: PublicItem;
  allowDownload: boolean;
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
}

const noop = () => undefined;

/** A file's card: glyph, name, size and Download (when the link allows it). */
export function FileCard({ token, item, allowDownload }: Pick<Props, 'token' | 'item' | 'allowDownload'>) {
  return (
    <div data-testid="public-file-card" className="flex h-full min-h-[240px] w-full flex-col items-center justify-center gap-3 p-6 text-center">
      <PlainItemGlyph item={item} size="lg" />
      <p className="max-w-full truncate text-base font-semibold text-[var(--ink)]">
        <ItemName name={item.name} type={item.type} context="drive" />
      </p>
      <p className="text-sm text-[var(--ink-2)]">{item.size > 0 ? formatBytes(item.size) : 'Preview not available for this kind of file'}</p>
      {allowDownload ? (
        <a
          href={urls.download(token, item.id)}
          download
          className="flex h-10 items-center gap-2 rounded-full bg-[var(--coral-strong)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </a>
      ) : null}
    </div>
  );
}

export function PublicFileViewer({ token, item, allowDownload, zoom = 1, onZoomChange = noop }: Props) {
  const id = viewerIdFor(item);
  const Viewer = id ? VIEWERS[id] : undefined;
  const [info, setInfo] = useState<FileSourceInfo | 'error' | null>(null);

  useEffect(() => {
    if (!Viewer) return;
    let live = true;
    fetchSource(token, item.id).then(
      (loaded) => live && setInfo(loaded),
      () => live && setInfo('error'),
    );
    return () => {
      live = false;
    };
  }, [token, item.id, Viewer]);

  const viewerItem = useMemo(() => toViewerItem(item), [item]);
  const source = useMemo(() => (info && info !== 'error' ? sourceOf(token, item.id, info) : null), [info, token, item.id]);

  if (!Viewer) return <FileCard token={token} item={item} allowDownload={allowDownload} />;
  if (info === 'error') return <ViewerMessage>This file is not available right now.</ViewerMessage>;
  if (!source) return <ViewerLoading />;
  return (
    <Suspense fallback={<ViewerLoading />}>
      <Viewer item={viewerItem} source={source} mode="full" zoom={zoom} onZoomChange={onZoomChange} />
    </Suspense>
  );
}
