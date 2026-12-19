/**
 * @file PhotoSizeControl.tsx
 * @description The phone's row of Photos controls, under the large title: the Photo size slider drawn like the docked bar's (a grid of small tiles at the small end, one large tile at the other, so it reads as a size control) with a 44 px hit height, a visible track and a 28 px thumb (a pinch on the grid steps the size too), and the Group pill naming the level (Years, Months, Days, All), which opens the same menu as the bar's. Desktop has both in the docked bar; on a phone the bar's tools live in the More menu, where a slider cannot be dragged.
 * Used by: PhotosView.
 */
import type { MouseEvent } from "react";
import { Layers } from "@/items/icons/lucide";
import { anchorOf, type PanelAnchor } from "@/items/ui/anchor";
import { SIZE_LABELS, SIZE_STEPS, isSize, type PhotoSize } from "@/lib/photosSize";
import { ZOOM_LABELS, type Zoom } from "@/lib/photosZoom";

const TILE = { viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinejoin: "round" } as const;
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

interface Props {
  size: PhotoSize;
  onSize: (size: PhotoSize) => void;
  zoom: Zoom;
  onGroup: (anchor: PanelAnchor) => void;
}

export function PhotoSizeControl({ size, onSize, zoom, onGroup }: Props) {
  return (
    <div className="flex items-center gap-2" data-testid="photos-phone-tools">
      <label className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-[var(--paper-3)] px-3.5 [&:has(:focus-visible)]:ring-2 [&:has(:focus-visible)]:ring-[var(--coral-line)] text-[var(--ink-2)]">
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
          className={`size-range min-w-0 flex-1 cursor-pointer ${FOCUS}`}
        />
        <svg aria-hidden="true" {...TILE} className="h-[18px] w-[18px] flex-none">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
        </svg>
      </label>
      <button
        type="button"
        aria-haspopup="menu"
        onClick={(event: MouseEvent<HTMLButtonElement>) => onGroup(anchorOf(event.currentTarget))}
        className={`flex h-11 flex-none items-center gap-1.5 rounded-full border border-[var(--line-2)] px-3.5 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] ${FOCUS}`}
      >
        <Layers className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
        Group
        <span className="font-normal text-[var(--ink-2)]">{ZOOM_LABELS[zoom]}</span>
      </button>
    </div>
  );
}
