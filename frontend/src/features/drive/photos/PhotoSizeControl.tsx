/**
 * @file PhotoSizeControl.tsx
 * @description The Photo size slider of the phone's View sheet, drawn like the docked bar's (a grid of small tiles at the small end, one large tile at the other, so it reads as a size control) with a 44 px hit height, a visible track and a 28 px thumb. A pinch on the photos steps the size too.
 * Used by: PhotosPhoneBar.
 */
import { SIZE_LABELS, SIZE_STEPS, isSize, type PhotoSize } from "@/lib/photosSize";

const TILE = { viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinejoin: "round" } as const;

interface Props {
  size: PhotoSize;
  onSize: (size: PhotoSize) => void;
}

export function PhotoSizeControl({ size, onSize }: Props) {
  return (
    <label className="flex h-11 items-center gap-3.5 text-[var(--ink-2)]">
      <svg aria-hidden="true" {...TILE} className="h-3 w-3 flex-none">
        <rect x="1.5" y="1.5" width="5" height="5" rx="1" />
        <rect x="9.5" y="1.5" width="5" height="5" rx="1" />
        <rect x="1.5" y="9.5" width="5" height="5" rx="1" />
        <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
      </svg>
      <input
        type="range"
        min={0}
        max={SIZE_STEPS - 1}
        step={1}
        value={size}
        aria-label="Photo size"
        aria-valuetext={SIZE_LABELS[size]}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (isSize(next)) onSize(next);
        }}
        className="size-range min-w-0 flex-1 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      />
      <svg aria-hidden="true" {...TILE} className="h-[18px] w-[18px] flex-none">
        <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
      </svg>
    </label>
  );
}
