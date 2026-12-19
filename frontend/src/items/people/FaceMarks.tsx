/**
 * @file FaceMarks.tsx
 * @description The face boxes over a photo, placed by the fractions the server keeps: the focused one outlined strongly (and, with `dim`, the rest of the photo darkened), the others only while `showAll`, and the dashed box being drawn. Decorative: the names are in the list beside the photo.
 * Used by: FacePhoto (the small copy in the side panel and the review queue), the face overlay on Quick Look's photo.
 */
import type { FaceBox } from "@/api/facesApi";
import { boxStyle } from "@/stores/selectors/people";

interface FaceMarksProps {
  boxes: readonly { id: string; box: FaceBox }[];
  focus: string | null;
  showAll: boolean;
  dim?: boolean;
  draft?: FaceBox | null;
  /** The zoom the marks are drawn under: their lines and corners keep their size on screen. */
  scale?: number;
}

export function FaceMarks({ boxes, focus, showAll, dim = false, draft = null, scale = 1 }: FaceMarksProps) {
  const px = (value: number) => `${value / scale}px`;
  return (
    <>
      {boxes.map(({ id, box }) => {
        const focused = id === focus;
        if (!focused && !showAll) return null;
        return (
          <span
            key={id}
            aria-hidden="true"
            data-testid={focused ? "face-box-focus" : "face-box"}
            className={`pointer-events-none absolute border-solid border-white ${focused ? "" : "opacity-80"} ${focused && dim ? "shadow-[0_0_0_9999px_rgb(0_0_0/0.28)]" : ""}`}
            style={{ ...boxStyle(box), borderWidth: px(focused ? 2.5 : 1.5), borderRadius: px(10) }}
          />
        );
      })}
      {draft ? <span aria-hidden="true" data-testid="face-box-draft" className="pointer-events-none absolute border-dashed border-white" style={{ ...boxStyle(draft), borderWidth: px(2), borderRadius: px(10) }} /> : null}
    </>
  );
}
