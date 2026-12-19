/**
 * @file ComicViewer.tsx
 * @description Comic archives (CBZ): one page at a time, each decoded and scaled by the server (WebP), with Quick Look's control pill (page, zoom, rotate) and PageUp/PageDown. The next page loads ahead. Arrow keys stay with Quick Look's item navigation.
 * Used by: the preview registry.
 */
import { useEffect, useState } from 'react';
import { comicPageUrl, fetchArchive } from '@/api/previewApi';
import type { ViewerProps } from '../registry';
import { useFilmstripDetail } from '../useFilmstripDetail';
import { ZoomableImage } from './ImageViewer';
import { ViewerLoading, ViewerMessage } from './shared';
import { ViewerPill } from './ViewerPill';

export function ComicViewer({ item, source, mode, zoom, onZoomChange }: ViewerProps) {
  const [pages, setPages] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    let live = true;
    fetchArchive(item.id).then(
      (listing) => live && setPages(listing.pages),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [item.id, source.sha]);

  // The page after this one is fetched ahead.
  useEffect(() => {
    if (pages !== null && page < pages) new Image().src = comicPageUrl(item.id, page + 1, source.token);
  }, [item.id, page, pages, source.token]);

  useEffect(() => {
    if (mode !== 'full') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'PageDown') setPage((p) => Math.min(pages ?? 1, p + 1));
      else if (event.key === 'PageUp') setPage((p) => Math.max(1, p - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, pages]);

  useFilmstripDetail(mode === 'full' && pages ? `Page ${page} of ${pages}` : null);

  if (failed) return <ViewerMessage source={source}>This comic archive can’t be opened here.</ViewerMessage>;
  if (pages === null) return <ViewerLoading />;
  if (pages === 0) return <ViewerMessage source={source}>This archive holds no images.</ViewerMessage>;
  const src = comicPageUrl(item.id, page, source.token);

  if (mode === 'compact') {
    return (
      <div className="flex max-h-[300px] items-center justify-center overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)]">
        <img src={comicPageUrl(item.id, 1, source.token)} alt={`First page of ${item.name}`} data-testid="viewer-comic" className="max-h-[300px] max-w-full object-contain" />
      </div>
    );
  }
  return (
    <div className="flex h-full w-full flex-col gap-3" data-testid="viewer-comic-full">
      <div className="min-h-0 flex-1">
        <ZoomableImage key={page} src={src} alt={`Page ${page} of ${item.name}`} zoom={zoom} onZoomChange={onZoomChange} onError={() => setFailed(true)} testId="viewer-comic" rotation={rotation} />
      </div>
      <ViewerPill
        page={{ current: page, total: pages, onPage: setPage, testId: 'comic-page-indicator' }}
        zoom={{ value: zoom, onChange: onZoomChange }}
        rotate={{ onRotate: () => setRotation((turn) => (turn + 90) % 360) }}
      />
    </div>
  );
}
