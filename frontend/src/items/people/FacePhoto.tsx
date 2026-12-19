/**
 * @file FacePhoto.tsx
 * @description A photo drawn at its own aspect ratio (its 768 px variant over the ThumbHash) with face boxes on top, placed by the fractions the server keeps. One box can be the focus: it is outlined and, with `dim`, the rest of the photo darkens. With `onDraw` the user drags a new box by hand ("Tag someone"); it is reported in fractions.
 * Used by: the review queue, the side panel's People section.
 */
import { useRef, type ReactNode } from "react";
import type { FaceBox } from "@/api/facesApi";
import { Thumb } from "@/items/children/Thumb";
import type { Item } from "@/items/types";
import { photoAspect } from "@/stores/selectors/people";
import { FaceMarks } from "./FaceMarks";
import { useBoxDrawing } from "./useBoxDrawing";

export interface PhotoBox {
  id: string;
  box: FaceBox;
}

interface FacePhotoProps {
  item: Pick<Item, "type" | "thumbs" | "thumbHash" | "meta">;
  boxes: readonly PhotoBox[];
  /** The box drawn strongly; the others only show while `showAll`. */
  focus?: string | null;
  showAll?: boolean;
  /** Darkens everything outside the focused box (the review question). */
  dim?: boolean;
  /** Turns on drawing: a drag reports a box. */
  onDraw?: (box: FaceBox) => void;
  /** Shown instead of the photo when it has no variant. */
  fallback?: ReactNode;
  className?: string;
}

export function FacePhoto({ item, boxes, focus = null, showAll = false, dim = false, onDraw, fallback, className = "" }: FacePhotoProps) {
  const frame = useRef<HTMLDivElement>(null);
  const { draft, handlers } = useBoxDrawing((clientX, clientY) => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
  }, onDraw);
  const drawing = onDraw !== undefined;

  return (
    <div
      ref={frame}
      data-testid="face-photo"
      className={`relative w-full overflow-hidden rounded-[var(--radius-list)] bg-[var(--paper-3)] ${drawing ? "cursor-crosshair touch-none" : ""} ${className}`}
      style={{ aspectRatio: String(photoAspect(item.meta)) }}
      {...handlers}
    >
      {item.thumbs && Object.keys(item.thumbs).length > 0 ? <Thumb item={item} size="m" /> : fallback}
      <FaceMarks boxes={boxes} focus={focus} showAll={showAll} dim={dim} draft={draft} />
    </div>
  );
}
