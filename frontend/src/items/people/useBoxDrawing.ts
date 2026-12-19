/**
 * @file useBoxDrawing.ts
 * @description "Tag someone"'s drag: a press starts a box at the photo point under it, a move shows the box drawn so far, and letting go reports it as fractions of the photo (a box too small to be a face is dropped). The caller says which photo point is under the pointer, so the same drag works on a small copy and on Quick Look's panned and zoomed photo.
 * Used by: FacePhoto, the face overlay on Quick Look's photo.
 */
import { useState, type PointerEvent as ReactPointerEvent } from "react";
import type { FaceBox } from "@/api/facesApi";
import { boxBetween } from "@/stores/selectors/people";

type Point = { x: number; y: number };

interface BoxDrawing {
  /** The box drawn so far, while the pointer is down. */
  draft: FaceBox | null;
  handlers: {
    onPointerDown?: (event: ReactPointerEvent) => void;
    onPointerMove?: (event: ReactPointerEvent) => void;
    onPointerUp?: (event: ReactPointerEvent) => void;
    onPointerCancel?: () => void;
  };
}

/** `fractionAt` gives the photo point (0..1) under a pointer; without `onDraw` nothing is drawn. */
export function useBoxDrawing(fractionAt: (clientX: number, clientY: number) => Point, onDraw: ((box: FaceBox) => void) | undefined): BoxDrawing {
  const [start, setStart] = useState<Point | null>(null);
  const [draft, setDraft] = useState<FaceBox | null>(null);
  if (!onDraw) return { draft: null, handlers: {} };
  const at = (event: ReactPointerEvent) => fractionAt(event.clientX, event.clientY);
  const stop = () => {
    setStart(null);
    setDraft(null);
  };
  return {
    draft,
    handlers: {
      onPointerDown: (event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setStart(at(event));
        setDraft(null);
      },
      ...(start
        ? {
            onPointerMove: (event: ReactPointerEvent) => setDraft(boxBetween(start, at(event))),
            onPointerUp: (event: ReactPointerEvent) => {
              const box = boxBetween(start, at(event));
              stop();
              if (box) onDraw(box);
            },
          }
        : {}),
      onPointerCancel: stop,
    },
  };
}
