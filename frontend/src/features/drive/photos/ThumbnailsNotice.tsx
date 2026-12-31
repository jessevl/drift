/**
 * @file ThumbnailsNotice.tsx
 * @description Says in Photos how many thumbnails the server still has to make, so tiles without a picture after a big upload do not look like photos that went missing.
 * Used by: PhotosView (above the Memories row).
 */

/** A few are made before the line could be read. */
const FROM = 10;

export function ThumbnailsNotice({ left }: { left: number }) {
  if (left < FROM) return null;
  return (
    <p role="status" data-testid="thumbnails-notice" className="m-0 rounded-[var(--radius-list)] bg-[var(--paper-2)] px-3.5 py-3 text-[13px] tabular-nums text-[var(--ink)]">
      Making thumbnails, {left.toLocaleString()} left. Pictures appear here as they are ready.
    </p>
  );
}
