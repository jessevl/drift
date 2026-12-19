/**
 * @file ImageViewer.tsx
 * @description Images and SVG: a native `<img>` (so an SVG's scripts never run), fitted to the whole space (sized from the original's dimensions in the file's metadata, so a smaller rendition fills it too), with the shared pan and zoom gestures (pinch, Ctrl/⌘ + wheel, drag and wheel to pan, double click or tap between fit and 100 %; see usePanZoom). The zoom reads in real pixels (100 % is one pixel of the original per screen pixel, trueZoom.ts); its control and rotate go into Quick Look's header (viewerHost.ts), or into a pill under the picture where there is no Quick Look. In Quick Look with Info open, the photo's face boxes are drawn on the picture itself (FaceOverlay). HEIC, TIFF and camera raws go through the server's decoded `l` variant when it exists, because browsers cannot show them; zoomed past what it can show sharply, the server's full-size decode replaces it once loaded. An SVG also gets a checkerboard background toggle and a "Source" view in the code viewer.
 * Used by: the preview registry; `ZoomableImage` also shows the pages of a comic archive.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePhoneWidth } from '@frameer/components/ui/FloatingSurface';
import { fetchEditSource } from '@/api/imageEditApi';
import { Code, Eye, Grid2x2 } from '@/items/icons/lucide';
import { parseLinkedId } from '@/items/linked/linkedItem';
import type { ViewerProps } from '../registry';
import { isHeif, isRawPhoto, needsDecodedVariant } from '../viewerIds';
import type { Size } from '../panZoom';
import { fitPicture, fittedFrame, fractionAt, FRAME_PX, pictureOnScreen, type PictureView } from '../pictureOverlay';
import { fitScaleOf, originalSize, toggleZoom, trueLimits } from '../trueZoom';
import { useViewerHost } from '../viewerHost';
import type { ZoomLimits } from '../zoom';
import { FaceOverlay } from '@/items/people/FaceOverlay';
import { usePanZoom } from '../usePanZoom';
import { OUTLINED_LINK } from './helpers';
import { ViewerLoading, ViewerMessage } from './shared';
import { ThumbStandIn } from '../ThumbStandIn';
import { useLivePlayback } from '@/items/live/useLivePlayback';
import { LiveControls, LiveVideo } from './LivePhotoLayer';
import { ZoomControl } from './ViewerPill';
import { needsSharper, useSharperImage, type SharperSource } from './useSharperImage';

/** A picture wider than this opens as the 1600 px rendition (see ImageViewer). */
const LARGE_FROM = 1800;

const TextViewer = lazy(() => import('./TextViewer').then((m) => ({ default: m.TextViewer })));

interface ZoomableImageProps {
  src: string;
  alt: string;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onError: () => void;
  testId: string;
  /** A checkerboard behind the picture, to see transparency. */
  checker?: boolean;
  /** A view rotation in degrees (0, 90, 180, 270); the picture is not changed on the server. */
  rotation?: number;
  /** Drawn over the picture with the same zoom, pan and rotation (a live photo's clip). */
  overlay?: ReactNode;
  /** Controls pinned to the picture's top left corner (a live photo's LIVE), not zoomed with it. */
  corner?: ReactNode;
  /** A sharper picture, loaded when the zoom goes past what `src` can show sharply (a HEIC or raw's original). */
  sharper?: SharperSource | null;
  /** Drawn on the picture's own pixels (not its frame), moving with its zoom, pan and turn (Quick Look's face boxes). */
  pictureLayer?: (view: PictureView) => ReactNode;
  /** Drawn under the picture until it has loaded (the photo's thumbnail). */
  standIn?: ReactNode;
  /** The original's pixel size (from the file's metadata): the fit is sized from it and the true scale counts its pixels, whichever rendition `src` is. */
  original?: Size | null;
  /** Told the true scale of the fitted view (screen pixels per original pixel) whenever it changes. */
  onFitScale?: (scale: number | null) => void;
  /** The zoom range relative to fit; fit to 8× by default. */
  limits?: ZoomLimits;
  /** What a double click or tap goes to; fit and 2× by default. */
  toggle?: (zoom: number) => number;
}

/** Light and dark squares from the line token, behind a transparent picture. */
const CHECKER = { backgroundImage: 'conic-gradient(var(--line) 25%, transparent 0 50%, var(--line) 0 75%, transparent 0)', backgroundSize: '16px 16px' } as const;
/** The size of an element's layout box (before transforms), kept current (zero until measured, and where there is no ResizeObserver). */
function useBoxSize(ref: React.RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setSize({ width: el.offsetWidth, height: el.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * An image fitted to its space, with the shared pan and zoom gestures (usePanZoom): pinch, Ctrl/⌘ + wheel or a trackpad
 * pinch zoom about the pointer, a drag or a plain wheel pans while zoomed, a double click or tap toggles fit and 2× (or
 * the caller's `toggle`: 100 % for a photo).
 */
export function ZoomableImage({ src, alt, zoom, onZoomChange, onError, testId, checker = false, rotation = 0, overlay, corner, sharper = null, pictureLayer, standIn, original = null, onFitScale, limits, toggle }: ZoomableImageProps) {
  const box = useRef<HTMLDivElement>(null);
  // The box as state too, so a layer on the picture can map a pointer through it without reading a ref during render.
  const [boxEl, setBoxEl] = useState<HTMLDivElement | null>(null);
  const boxRef = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    setBoxEl(el);
  }, []);
  const size = useBoxSize(box);
  const img = useRef<HTMLImageElement>(null);
  const shownSize = useBoxSize(img);
  const [natural, setNatural] = useState<Size>({ width: 0, height: 0 });
  const [cornerAt, setCornerAt] = useState<{ left: number; top: number } | null>(null);
  // A quarter turn swaps the picture's width and height, so its limits swap with them and it still fits.
  const sideways = rotation % 180 !== 0;
  // The size at fit comes from the original where it is known, so a smaller rendition (a HEIC's `l` variant) fills the space too; until a size is known, CSS fits the picture.
  // An original whose shape differs from the loaded picture's (metadata not yet updated after an edit that cropped) is not trusted.
  const sameShape = !original || natural.width === 0 || Math.abs(original.width / original.height - natural.width / natural.height) < 0.02 * (natural.width / natural.height);
  const intrinsic = (sameShape ? original : null) ?? (natural.width > 0 ? natural : null);
  const frame = intrinsic ? fittedFrame(intrinsic, sideways ? { width: size.height, height: size.width } : size) : null;
  const placeCorner = () => {
    const el = img.current;
    if (el && corner) setCornerAt({ left: el.offsetLeft, top: el.offsetTop });
  };
  // The picture's corner moves with the space around it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(placeCorner, [size.width, size.height, rotation, frame?.width, frame?.height, corner !== undefined && corner !== null]);
  const content = sideways ? { width: shownSize.height, height: shownSize.width } : shownSize;
  const { pan, live } = usePanZoom({ target: box, zoom, onZoomChange, content, viewport: size, limits, toggle });
  const pixelRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  // 100 % is one original pixel per physical screen pixel (CSS px × devicePixelRatio), counted on the original, not the rendition shown.
  const fitScale = intrinsic ? fitScaleOf(frame ? frame.width - FRAME_PX : fitPicture(shownSize, natural).width, pixelRatio, intrinsic.width) : null;
  useEffect(() => onFitScale?.(fitScale), [onFitScale, fitScale]);
  const shown = useSharperImage(src, sharper, needsSharper(shownSize.width - FRAME_PX, zoom, pixelRatio, natural.width));
  // The picture's own pixels inside the frame, where a layer on the picture goes; a pointer maps back through the same pan, zoom and turn.
  const picture = fitPicture(shownSize, natural.width > 0 ? natural : null);
  const view: PictureView = {
    zoom,
    rotation,
    fractionAt: (clientX, clientY) => {
      const rect = boxEl?.getBoundingClientRect();
      return rect ? fractionAt({ x: clientX, y: clientY }, pictureOnScreen(rect, picture, pan, zoom, rotation), rotation) : { x: 0, y: 0 };
    },
  };

  // No transition while a gesture moves the picture, so it stays under the fingers; the buttons and a double click ease.
  const transform = {
    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
    transformOrigin: 'center',
    transition: live ? 'none' : 'transform var(--dur-base) var(--ease-out)',
  };

  return (
    <div
      ref={boxRef}
      data-testid={`${testId}-box`}
      className={`relative flex h-full w-full items-center justify-center overflow-hidden ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
      style={{ touchAction: 'none' }}
    >
      {natural.width === 0 ? standIn : null}
      <img
        ref={img}
        src={shown}
        alt={alt}
        draggable={false}
        // Decoded off the main thread, so a held arrow key is not held up by the picture arriving.
        decoding="async"
        onLoad={(event) => {
          const picture = event.currentTarget;
          const ready = () => {
            setNatural({ width: picture.naturalWidth, height: picture.naturalHeight });
            placeCorner();
          };
          // The thumbnail under it stays until the picture is decoded, so the swap never shows a blank frame.
          if (natural.width === 0 && typeof picture.decode === 'function') picture.decode().then(ready, ready);
          else ready();
        }}
        onError={onError}
        data-testid={testId}
        data-sharp={shown !== src ? 'original' : undefined}
        className="box-border max-h-full max-w-full select-none rounded-[13px] bg-transparent object-contain"
        style={{
          ...transform,
          ...(frame ? { width: frame.width, height: frame.height } : {}),
          ...(sideways && size.width > 0 ? { maxWidth: size.height, maxHeight: size.width } : {}),
          ...(checker ? CHECKER : {}),
        }}
      />
      {overlay ? (
        // Centered like the picture, so the same transform puts it on the picture.
        <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={transform}>
          {overlay}
        </div>
      ) : null}
      {pictureLayer && picture.width > 0 && picture.height > 0 ? (
        // Centred like the picture and sized to its pixels, under the same transform.
        <div className="pointer-events-none absolute inset-0" style={transform}>
          <div data-testid={`${testId}-picture`} className="absolute left-1/2 top-1/2" style={{ width: picture.width, height: picture.height, marginLeft: -picture.width / 2, marginTop: -picture.height / 2 }}>
            {pictureLayer(view)}
          </div>
        </div>
      ) : null}
      {corner && cornerAt ? (
        <div data-no-pan className="absolute z-[1]" style={{ left: cornerAt.left + 12, top: cornerAt.top + 12 }} onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
          {corner}
        </div>
      ) : null}
    </div>
  );
}

export function ImageViewer({ item, source, mode, zoom, onZoomChange }: ViewerProps) {
  const [failed, setFailed] = useState(false);
  const [checker, setChecker] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [rotation, setRotation] = useState(0);
  const decoded = needsDecodedVariant(item) ? source.variantUrl('l') : null;
  const svg = /\.svg$/i.test(item.name) || source.mime === 'image/svg+xml';
  // A big JPEG, PNG or WebP opens as the server's 1600 px rendition (a few hundred KB, cached when the neighbour was prepared) and the original takes over when the zoom needs more pixels, so the picture is sharp at once instead of after the whole original has downloaded.
  const large = mode === 'full' && !decoded && !svg && /^image\/(jpeg|png|webp)$/.test(source.mime) && (originalSize(item.meta)?.width ?? 0) > LARGE_FROM ? source.variantUrl('l') : null;
  const src = mode === 'compact' ? (source.variantUrl('m') ?? decoded ?? source.url) : (decoded ?? large ?? source.url);
  const live = useLivePlayback(item, mode === 'full' && !svg);
  // Zoomed past the decoded variant, a HEIC, TIFF or raw loads the server's full-size decode of this version (the photo editor's source); a linked folder's file has no versions to ask for.
  const sharper = useMemo<SharperSource | null>(() => {
    if (large) return { key: `${item.id}:${item.currentVersion}:original`, load: (signal) => fetch(source.url, { signal }).then((response) => (response.ok ? response.blob() : Promise.reject(new Error('original unavailable')))) };
    return decoded && item.currentVersion && !parseLinkedId(item.id) ? { key: `${item.id}:${item.currentVersion}`, load: (signal) => fetchEditSource(item.id, item.currentVersion, signal) } : null;
  }, [large, source.url, decoded, item.id, item.currentVersion]);
  const host = useViewerHost();
  const phone = usePhoneWidth();
  const original = useMemo(() => originalSize(item.meta), [item.meta]);
  // The fitted view's true scale, from the picture once it is laid out; Quick Look's keys step with it too.
  const [fitScale, setFitScale] = useState<number | null>(null);
  const setHostScale = host?.setFitScale;
  useEffect(() => setHostScale?.(fitScale), [setHostScale, fitScale]);
  const toggle = useMemo(() => (fitScale ? (z: number) => toggleZoom(z, fitScale) : undefined), [fitScale]);

  const raw = isRawPhoto(item);
  if (failed || (raw && !decoded)) {
    return <ViewerMessage source={source}>{raw ? 'No preview is available for this raw photo yet. Download it to open it in a photo app.' : 'This image can’t be shown here.'}</ViewerMessage>;
  }
  if (mode === 'compact') {
    return (
      <div className="flex max-h-[240px] items-center justify-center overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)]">
        <img src={src} alt={item.name} onError={() => setFailed(true)} data-testid="viewer-image" className="max-h-[240px] max-w-full object-contain" />
      </div>
    );
  }
  // What the picture on screen is: the camera's own JPEG preview, or a conversion, not the original bytes.
  const note = raw ? 'RAW preview' : decoded && isHeif(item) ? 'Converted for preview' : null;
  const picture = (
    <ZoomableImage
      src={src}
      alt={item.name}
      zoom={zoom}
      onZoomChange={onZoomChange}
      onError={() => setFailed(true)}
      testId="viewer-image"
      sharper={sharper}
      checker={checker}
      rotation={rotation}
      overlay={live.url ? <LiveVideo playback={live} /> : null}
      corner={live.live ? <LiveControls playback={live} /> : null}
      pictureLayer={(view) => <FaceOverlay itemId={item.id} view={view} />}
      standIn={<ThumbStandIn item={item} />}
      original={original}
      onFitScale={setFitScale}
      limits={fitScale ? trueLimits(fitScale) : undefined}
      toggle={toggle}
    />
  );
  // The zoom and rotate go into Quick Look's header; without one (the share page), into a pill under the picture.
  const control =
    fitScale && !showSource ? (
      <ZoomControl zoom={zoom} fitScale={fitScale} onChange={onZoomChange} onRotate={() => setRotation((turn) => (turn + 90) % 360)} placement={host?.tools ? 'header' : 'pill'} compact={phone} />
    ) : null;
  // A phone zooms by pinching: its header keeps the room for the title and Share.
  const pill = control && host?.tools ? (phone ? null : createPortal(control, host.tools)) : control ? <div className="flex flex-none justify-center" data-testid="viewer-pill">{control}</div> : null;
  if (!svg) {
    return (
      <div className="flex h-full w-full flex-col gap-3">
        <div className="relative min-h-0 flex-1">
          {picture}
          {note ? (
            <span data-testid="viewer-image-note" className={`pointer-events-none absolute top-2 ${live.live ? 'right-2' : 'left-2'} rounded-full border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)]`}>
              {note}
            </span>
          ) : null}
        </div>
        {pill}
      </div>
    );
  }
  return (
    <div className="flex h-full w-full flex-col gap-3">
      <div className="flex h-11 flex-none items-center justify-end gap-2 px-1">
        {showSource ? null : (
          <button type="button" aria-pressed={checker} onClick={() => setChecker((on) => !on)} className={OUTLINED_LINK}>
            <Grid2x2 className="h-4 w-4" aria-hidden="true" />
            Checkerboard
          </button>
        )}
        <button type="button" aria-pressed={showSource} onClick={() => setShowSource((on) => !on)} className={OUTLINED_LINK}>
          {showSource ? <Eye className="h-4 w-4" aria-hidden="true" /> : <Code className="h-4 w-4" aria-hidden="true" />}
          {showSource ? 'Image' : 'View source'}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {showSource ? (
          <Suspense fallback={<ViewerLoading />}>
            <TextViewer item={item} source={source} mode="full" zoom={zoom} onZoomChange={onZoomChange} />
          </Suspense>
        ) : (
          picture
        )}
      </div>
      {pill}
    </div>
  );
}
