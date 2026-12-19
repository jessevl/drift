/**
 * @file trackDrag.ts
 * @description Follows one pointer from its pointerdown until it is released, for the tools on the photo (moving the crop, a pin, a brush stroke, a new heal spot). When a second finger touches the screen meanwhile, the user is pinching to zoom (usePanZoom), not drawing: the drag is cancelled, so the caller puts back what the first finger changed.
 * Used by: CropOverlay and LocalOverlay.
 */

interface DragHandlers {
  move: (event: PointerEvent) => void;
  end: () => void;
  /** A pinch began: undo the drag. */
  cancel: () => void;
}

export function trackDrag(start: { pointerId: number }, { move, end, cancel }: DragHandlers): void {
  const id = start.pointerId;
  const onMove = (e: PointerEvent) => e.pointerId === id && move(e);
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    stop();
    end();
  };
  const onCancel = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    stop();
    cancel();
  };
  // Seen before anything else (capture on the window), so the second finger cancels before the pinch starts.
  const onOther = (e: PointerEvent) => {
    if (e.pointerId === id || e.pointerType !== 'touch') return;
    stop();
    cancel();
  };
  function stop() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('pointerdown', onOther, true);
  }
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('pointerdown', onOther, true);
}
