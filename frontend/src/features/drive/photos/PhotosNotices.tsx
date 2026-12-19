/**
 * @file PhotosNotices.tsx
 * @description The quiet notices of Photos: the empty state per filter, the one for a workspace without a Photos folder (Upload and Choose folders), the full-page error with Retry when the first page fails, and the one-line note with Retry when a later page fails.
 * Used by: PhotosView.
 */
import type { MediaFilter } from "@/api/mediaApi";
import { EmptyState } from "@frameer/components/ui/EmptyState";
import { Button } from "@frameer/components";

const EMPTY_TEXT: Record<MediaFilter, string> = {
  all: "Photos you upload appear here, by the day they were taken.",
  favorites: "Tap the heart on a photo and it lands here.",
  videos: "Videos you upload appear here.",
  screenshots:
    "Screenshots are found by their file name, or a PNG a camera did not make.",
  nolocation:
    "Every photo here has a location, or you have set one for them all.",
  places:
    "Photos and videos with a location appear here. Cameras and phones add it when location is on.",
};

export function PhotosEmpty({ filter, query = "" }: { filter: MediaFilter; query?: string }) {
  if (query !== "")
    return (
      <EmptyState kind="photos" testId="photos-empty">
        No photos match “{query}”. Try a place, a camera or a month.
      </EmptyState>
    );
  return (
    <EmptyState
      kind={filter === "favorites" ? "favorites" : "photos"}
      testId="photos-empty"
    >
      {EMPTY_TEXT[filter]}
    </EmptyState>
  );
}

/** The workspace has no Photos folder and nothing is chosen: say what Photos shows, and offer the two ways out. */
export function PhotosNoFolder({
  onUpload,
  onChoose,
}: {
  onUpload: () => void;
  onChoose: () => void;
}) {
  return (
    <EmptyState
      kind="photos"
      testId="photos-no-folder"
      action={
        <div className="flex items-center gap-2">
          <Button type="button" onClick={onUpload}>
            Upload
          </Button>
          <Button type="button" variant="secondary" onClick={onChoose}>
            Choose folders
          </Button>
        </div>
      }
    >
      Photos shows the Photos folder.
    </EmptyState>
  );
}

export function PhotosFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 px-6 py-16 text-center text-sm text-[var(--ink-2)]"
    >
      <p>Could not load your photos.</p>
      <button
        type="button"
        onClick={onRetry}
        className="h-8 rounded-full border border-[var(--line-2)] px-4 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)]"
      >
        Retry
      </button>
    </div>
  );
}

export function PhotosRetryNote({ onRetry }: { onRetry: () => void }) {
  return (
    <p
      role="alert"
      className="py-3 text-center text-[13px] text-[var(--ink-2)]"
    >
      Some photos did not load.{" "}
      <button
        type="button"
        onClick={onRetry}
        className="border-0 bg-transparent p-0 font-medium text-[var(--coral-ink)] underline"
      >
        Retry
      </button>
    </p>
  );
}
