/**
 * @file PhotosPhoneBar.tsx
 * @description The phone's line under the bar in Photos, always there: at the left the count while the timeline is at its top, and once it scrolls the day (or month) in view with its place, a button that opens a sheet of months to jump to; at the right the View button. The View sheet holds the grouping, the photo size and the filter, which a desktop has in its docked bar. The drive's list head (PhoneListHead) is the same line, so nothing moves between Files and Photos.
 * It is solid paper, not glass: the photos and the day headers pass right under its text.
 * Used by: PhotosView.
 */
import { useState } from "react";
import type { MediaFilter, MediaMonth } from "@/api/mediaApi";
import { ChevronDown } from "@/items/icons/lucide";
import { anchorOf, type PanelAnchor } from "@/items/ui/anchor";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { PhoneViewButton, PhoneViewChips, PhoneViewSection, PhoneViewSegments, PhoneViewSheet } from "@/items/ui/PhoneView";
import type { PhotoSize } from "@/lib/photosSize";
import { FILTER_LABELS, FILTERS, ZOOM_LABELS, ZOOM_LEVELS, type Zoom } from "@/lib/photosZoom";
import { monthLabel } from "./photoFacts";
import { PhotoSizeControl } from "./PhotoSizeControl";

interface PhotosPhoneBarProps {
  /** What is in view, or null while the timeline is at its top. */
  now: { label: string; place: string } | null;
  /** How many photos there are; shown at the top. */
  count: string;
  months: readonly MediaMonth[];
  onJumpMonth: (month: string) => void;
  zoom: Zoom;
  onZoom: (zoom: Zoom) => void;
  size: PhotoSize;
  onSize: (size: PhotoSize) => void;
  filter: MediaFilter;
  onFilter: (filter: MediaFilter) => void;
}

const LEVELS = ZOOM_LEVELS.map((id) => ({ id, label: ZOOM_LABELS[id] }));
const SHOWN = FILTERS.map((id) => ({ id, label: FILTER_LABELS[id] }));

export function PhotosPhoneBar({ now, count, months, onJumpMonth, zoom, onZoom, size, onSize, filter, onFilter }: PhotosPhoneBarProps) {
  const [view, setView] = useState<PanelAnchor | null>(null);
  const [jump, setJump] = useState<PanelAnchor | null>(null);
  const filtered = filter !== "all";
  return (
    <div
      data-testid="photos-phone-bar"
      className={`absolute inset-x-0 top-[var(--stage-top)] z-[5] flex h-11 items-center justify-between gap-3 bg-[var(--paper)] pl-4 pr-1.5 ${now ? "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-[var(--line)]" : ""}`}
    >
      {now ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={jump !== null}
          onClick={(event) => setJump(anchorOf(event.currentTarget))}
          className="flex h-full min-w-0 items-center gap-2 rounded-[var(--radius-tab)] text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
        >
          <span className="flex-none text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{now.label}</span>{" "}
          {now.place ? <span className="min-w-0 truncate text-[13.5px] text-[var(--ink-2)]">{now.place}</span> : null}
          <ChevronDown className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" />
        </button>
      ) : (
        <p className="min-w-0 truncate text-[13.5px] tabular-nums text-[var(--ink-2)]" data-testid="photos-count">
          {count}
        </p>
      )}
      <PhoneViewButton label={filtered ? FILTER_LABELS[filter] : ZOOM_LABELS[zoom]} filtered={filtered} open={view !== null} onOpen={setView} />
      {view ? (
        <PhoneViewSheet anchor={view} onClose={() => setView(null)}>
          <PhoneViewSegments label="Group by" options={LEVELS} value={zoom} onChange={onZoom} />
          {/* The cards of Months and Years have one size on a phone. */}
          {zoom === "days" || zoom === "all" ? (
            <PhoneViewSection title="Photo size">
              <PhotoSizeControl size={size} onSize={onSize} />
            </PhoneViewSection>
          ) : null}
          <PhoneViewSection title="Show">
            <PhoneViewChips label="Show" choices={SHOWN} value={filter} onChange={onFilter} />
          </PhoneViewSection>
        </PhoneViewSheet>
      ) : null}
      {jump ? (
        <FloatingPanel sheet anchor={jump} onClose={() => setJump(null)} label="Jump to month" header={<h2 className="text-lg font-semibold tracking-[-0.02em]">Jump to month</h2>}>
          <ul className="m-0 list-none p-0">
            {months.map((m) => (
              <li key={m.month}>
                <button
                  type="button"
                  onClick={() => {
                    setJump(null);
                    onJumpMonth(m.month);
                  }}
                  className="flex h-11 w-full items-center justify-between rounded-[var(--radius-tab)] text-left text-[15px] text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                  <span>{monthLabel(m.month)}</span>
                  <span className="text-[13px] tabular-nums text-[var(--ink-2)]">{m.count.toLocaleString()}</span>
                </button>
              </li>
            ))}
          </ul>
        </FloatingPanel>
      ) : null}
    </div>
  );
}
