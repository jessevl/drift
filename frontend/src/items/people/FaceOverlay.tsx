/**
 * @file FaceOverlay.tsx
 * @description The face boxes on Quick Look's photo itself, laid on the picture's pixels so they follow its fit, pan, zoom and turn: the face whose name is hovered or focused in Quick Look's Info is outlined, and while "Tag someone" is on every box shows and a drag on the photo draws a new one (crosshair; the drag draws instead of panning; Esc stops drawing). What to draw comes from the face overlay store, which Quick Look's People section fills.
 * Used by: ImageViewer (Quick Look's photo).
 */
import { useEffect } from "react";
import type { PictureView } from "@/items/preview/pictureOverlay";
import { useFaceOverlayStore } from "@/stores/faceOverlayStore";
import { FaceMarks } from "./FaceMarks";
import { useBoxDrawing } from "./useBoxDrawing";

export function FaceOverlay({ itemId, view }: { itemId: string; view: PictureView }) {
  const overlay = useFaceOverlayStore((s) => (s.overlay?.item === itemId ? s.overlay : null));
  const drawing = overlay?.drawing === true;
  const { draft, handlers } = useBoxDrawing(view.fractionAt, overlay?.drawing ? overlay.onDraw : undefined);
  const cancel = overlay?.drawing ? overlay.onCancel : null;

  // Esc stops drawing before Quick Look sees it (where it would go back to fit or close).
  useEffect(() => {
    if (!cancel) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [cancel]);

  if (!overlay) return null;
  return (
    <div aria-hidden="true" data-testid="face-overlay" className="absolute inset-0">
      <FaceMarks boxes={overlay.boxes} focus={overlay.focus} showAll={drawing} draft={draft} scale={view.zoom} />
      {/* `data-no-pan`: a drag here draws a box; the pan and zoom gestures leave it alone (two fingers and the wheel still zoom). */}
      {drawing ? <div data-no-pan data-testid="face-draw-layer" className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none" {...handlers} /> : null}
    </div>
  );
}
