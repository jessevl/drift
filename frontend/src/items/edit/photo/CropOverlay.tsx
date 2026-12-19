/**
 * @file CropOverlay.tsx
 * @description The crop rectangle over the whole (turned and straightened) picture: drag it to move, drag a corner to resize (keeping the chosen ratio), thirds drawn inside. A pinch that starts during a drag cancels it. It is a focusable group: arrow keys move it by 1 %, Shift and arrows resize it.
 * Used by: PhotoStage.
 */
import { useRef } from 'react';
import { aspectOf, moveCrop, resizeCrop, type CropRect } from './engine/geometry';
import { trackDrag } from './trackDrag';

type Corner = 'nw' | 'ne' | 'sw' | 'se';

interface CropOverlayProps {
  crop: CropRect;
  ratio: string;
  /** The turned picture's pixel size, for ratios. */
  turned: [number, number];
  onChange: (crop: CropRect, transient: boolean) => void;
  onCommit: () => void;
}

export function CropOverlay({ crop, ratio, turned, onChange, onCommit }: CropOverlayProps) {
  const box = useRef<HTMLDivElement>(null);
  const [rw, rh] = turned;
  const aspect = aspectOf(ratio, rw, rh);

  const drag = (event: React.PointerEvent, mode: 'move' | Corner) => {
    const rect = box.current?.parentElement?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    event.stopPropagation();
    const start = { x: event.clientX, y: event.clientY, crop };
    trackDrag(event, {
      move: (e) => {
        // The box's on-screen rectangle includes the stage's zoom, so a drag maps to the same fraction at any zoom.
        const dx = (e.clientX - start.x) / rect.width;
        const dy = (e.clientY - start.y) / rect.height;
        onChange(mode === 'move' ? moveCrop(start.crop, dx, dy) : resizeCrop(start.crop, mode, dx, dy, aspect, rw, rh), true);
      },
      end: onCommit,
      cancel: () => {
        onChange(start.crop, true);
        onCommit();
      },
    });
  };

  const onKey = (event: React.KeyboardEvent) => {
    const step = 0.01;
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = delta[event.key];
    if (!d) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(event.shiftKey ? resizeCrop(crop, 'se', d[0], d[1], aspect, rw, rh) : moveCrop(crop, d[0], d[1]), false);
  };

  return (
    <div
      ref={box}
      role="group"
      tabIndex={0}
      aria-label="Crop area. Arrow keys move it, Shift and arrows resize it."
      data-testid="crop-box"
      // A drag here moves the crop; the stage pans with Space, the middle button, two fingers or the wheel.
      data-no-pan
      onKeyDown={onKey}
      onPointerDown={(e) => drag(e, 'move')}
      className="absolute cursor-move touch-none border-2 border-[var(--paper)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`, boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.5)' }}
    >
      {[1, 2].map((i) => (
        <span key={`v${i}`} aria-hidden="true" className="absolute inset-y-0 w-px bg-[var(--paper)] opacity-50" style={{ left: `${(i * 100) / 3}%` }} />
      ))}
      {[1, 2].map((i) => (
        <span key={`h${i}`} aria-hidden="true" className="absolute inset-x-0 h-px bg-[var(--paper)] opacity-50" style={{ top: `${(i * 100) / 3}%` }} />
      ))}
      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
        <span
          key={corner}
          aria-hidden="true"
          onPointerDown={(e) => drag(e, corner)}
          className="absolute h-5 w-5 touch-none rounded-full border-2 border-[var(--paper)] bg-[var(--ink)]"
          style={{ [corner.includes('n') ? 'top' : 'bottom']: -10, [corner.includes('w') ? 'left' : 'right']: -10, cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize' }}
        />
      ))}
    </div>
  );
}
