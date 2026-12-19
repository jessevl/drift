/**
 * @file PhotoStage.tsx
 * @description The photo area of the editor: the edited picture fitted to the space, the compare views (split with a draggable divider, side by side), the original while \ is held or the compare button is pressed, and the crop rectangle or the heal and mask tools while they are open. It pans and zooms with Quick Look's gestures (usePanZoom): pinch, Ctrl/⌘ + wheel or a trackpad pinch zoom about the pointer, a plain wheel or two-finger scroll pans, a drag pans where no tool draws, Space + drag and a middle-button drag pan anywhere, a double click toggles fit and 2×. Side by side, both halves show the same region. A pill shows the zoom and goes back to fit.
 *
 * Zooming resizes the photo's box rather than scaling it with a transform, so the tools' pointer maths (fractions of the box's on-screen rectangle) and their pins, handles and hairlines stay as they are at any zoom. The canvases keep the screen proxy's pixels (at most PROXY_PIXELS, about 2 MP): the engine renders the whole frame, not a region, so far past fit the photo is the proxy enlarged and softer than the original; the saved render is always full size.
 * Used by: the photo editor (desktop and phone).
 */
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Point } from '../../preview/panZoom';
import { usePanZoom } from '../../preview/usePanZoom';

export type CompareMode = 'edited' | 'split' | 'side';

interface PhotoStageProps {
  after: RefObject<HTMLCanvasElement | null>;
  before: RefObject<HTMLCanvasElement | null>;
  /** The rendered picture's size, for its shape. */
  size: [number, number];
  mode: CompareMode;
  showOriginal: boolean;
  name: string;
  /** Drawn over the picture (the crop rectangle, the heal and mask tools). */
  overlay?: ReactNode;
  padding?: number;
  /** 1 is "fit"; the editor keeps it for its keys (+, −, 0, Esc). */
  zoom: number;
  onZoomChange: (zoom: number) => void;
}

/** The largest box of the picture's shape inside the available space. */
function fit(w: number, h: number, room: [number, number]): [number, number] {
  if (w <= 0 || h <= 0 || room[0] <= 0 || room[1] <= 0) return [0, 0];
  const s = Math.min(room[0] / w, room[1] / h);
  return [Math.floor(w * s), Math.floor(h * s)];
}

const LABEL = 'pointer-events-none absolute rounded-full bg-[var(--paper)]/80 px-2.5 py-0.5 text-xs text-[var(--ink)]';
/** The gap between the halves of side by side. */
const GAP = 12;

export function PhotoStage({ after, before, size, mode, showOriginal, name, overlay, padding = 28, zoom, onZoomChange }: PhotoStageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const cells = useRef<(HTMLDivElement | null)[]>([]);
  const [area, setArea] = useState<[number, number]>([0, 0]);
  const [split, setSplit] = useState(0.5);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const measure = () => setArea([el.clientWidth, el.clientHeight]);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const side = mode === 'side' && !overlay;
  // Each half of side by side is a cell of its own; both show the same pan and zoom.
  const cell = { width: side ? (area[0] - GAP) / 2 : area[0], height: area[1] };
  const [w, h] = fit(size[0], size[1], [cell.width - (side ? padding : padding * 2), cell.height - padding * 2]);
  // The zoom's origin is the centre of the half under the pointer.
  const originAt = (x: number, y: number): Point => {
    const rects = cells.current.flatMap((c) => (c ? [c.getBoundingClientRect()] : []));
    const r = rects.find((rect) => x >= rect.left && x <= rect.right) ?? rects[rects.length - 1];
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x, y };
  };
  const { pan, live, spaceHeld } = usePanZoom({ target: stage, zoom, onZoomChange, content: { width: w, height: h }, viewport: cell, originAt, spacePans: true });

  const zw = w * zoom;
  const zh = h * zoom;
  const box = {
    width: zw,
    height: zh,
    left: (cell.width - zw) / 2 + pan.x,
    top: (cell.height - zh) / 2 + pan.y,
    // A gesture is followed as it moves; the keys and a double click ease (and reduced motion makes that instant).
    transition: live ? 'none' : ['width', 'height', 'left', 'top'].map((p) => `${p} var(--dur-base) var(--ease-out)`).join(', '),
  };
  const canvasClass = 'absolute inset-0 block h-full w-full';
  // The labels sit in the photo's corners, or the view's when the zoomed photo runs past them.
  const corner = { top: Math.max(0, box.top) + 12, left: Math.max(0, box.left) + 12, right: Math.max(0, cell.width - box.left - zw) + 12 };
  const atLeft = { top: corner.top, left: corner.left, transition: box.transition };
  const atRight = { top: corner.top, right: corner.right, transition: box.transition.replaceAll('left', 'right') };

  const dragSplit = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    const move = (e: PointerEvent) => setSplit(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const splitting = mode === 'split' && !showOriginal && !overlay;
  const CELL = 'relative h-full min-w-0 flex-1 overflow-hidden';
  return (
    <div ref={stage} className={`relative flex min-h-0 min-w-0 flex-1 overflow-hidden ${spaceHeld ? 'cursor-grab active:cursor-grabbing' : ''}`} style={{ gap: GAP, touchAction: 'none' }} data-testid="photo-stage-area">
      {side ? (
        <div ref={(el) => void (cells.current[0] = el)} className={CELL}>
          <div className="absolute overflow-hidden rounded-[4px]" style={box}>
            <canvas ref={before} role="img" aria-label={`${name}, original`} className={canvasClass} />
          </div>
          <span className={LABEL} style={atLeft}>Before</span>
        </div>
      ) : null}
      <div ref={(el) => void (cells.current[1] = el)} className={CELL}>
        <div className="absolute overflow-hidden rounded-[4px]" style={box} data-testid="photo-stage">
          <canvas ref={after} role="img" aria-label={showOriginal ? `${name}, original` : `${name}, edited`} className={canvasClass} />
          {!side ? (
            <canvas
              ref={before}
              aria-hidden="true"
              className={canvasClass}
              style={{ visibility: showOriginal || splitting ? 'visible' : 'hidden', clipPath: splitting ? `inset(0 ${(1 - split) * 100}% 0 0)` : undefined }}
            />
          ) : null}
          {splitting ? (
            <>
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 bg-[var(--ink)] shadow-[var(--shadow-float)]" style={{ left: `calc(${split * 100}% - 1px)` }} />
              <div
                role="slider"
                tabIndex={0}
                aria-label="Split position"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(split * 100)}
                onPointerDown={dragSplit}
                onKeyDown={(e) => {
                  const d = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0;
                  if (!d) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setSplit((s) => Math.min(1, Math.max(0, s + d)));
                }}
                className="absolute top-1/2 -ml-[17px] -mt-[17px] h-[34px] w-[34px] cursor-ew-resize touch-none rounded-full border-2 border-[var(--ink)] bg-[var(--paper)] shadow-[var(--shadow-float)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                style={{ left: `${split * 100}%` }}
              />
            </>
          ) : null}
          {overlay}
        </div>
                {splitting ? (
          <>
            <span className={LABEL} style={atLeft}>Before</span>
            <span className={LABEL} style={atRight}>After</span>
          </>
        ) : null}
        {side ? <span className={LABEL} style={atLeft}>After</span> : null}
        {showOriginal && !splitting ? <span className={LABEL} style={atLeft}>Original</span> : null}
      </div>
      {zoom > 1 ? (
        <button
          type="button"
          onClick={() => onZoomChange(1)}
          aria-label={`Zoom ${Math.round(zoom * 100)}%. Back to fit`}
          title="Back to fit (0)"
          data-testid="photo-zoom"
          className="absolute bottom-3 left-1/2 z-[1] -translate-x-1/2 rounded-full bg-[var(--paper)]/80 px-3 py-1 text-xs font-medium tabular-nums text-[var(--ink)] outline-none hover:bg-[var(--paper)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          {Math.round(zoom * 100)}%
        </button>
      ) : null}
    </div>
  );
}
