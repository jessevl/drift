/**
 * @file PageVersionScrubber.tsx
 * @description The scrubber of a page's history: a slider with one stop per snapshot, oldest to newest, under the preview bar. Dragging it (or the arrow keys) switches the read-only preview to that snapshot; the preview's change rules show what differs from the current page. A coral region on the track spans from the stop before to this one, and a line under it says "Changed in v3" with the first block that version changed (the page supplies `changeIn`; the line jumps to that block).
 * Based on the file scrubber (items/quicklook/VersionScrubber.tsx)
 *
 * Used by: SnapshotOverlay.
 */
import { useEffect, useState } from 'react';
import { listPageVersions, type PageVersion } from '@/api/pageVersionsApi';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { stopsOf, versionName } from './versionFormat';

/** What a version changed first compared with the stop before it. `blockId` is '' for something it removed. */
export interface ChangeIn {
  blockId: string;
  excerpt: string;
  removed: boolean;
}

interface ScrubberProps {
  itemId: string;
  version: PageVersion;
  /** Compares a stop with the one before it; null when nothing changed. */
  changeIn?: (previous: PageVersion, version: PageVersion) => Promise<ChangeIn | null>;
  /** Scrolls the preview to a block. */
  onJump?: (blockId: string) => void;
}

export function PageVersionScrubber({ itemId, version, changeIn, onJump }: ScrubberProps) {
  const [stops, setStops] = useState<PageVersion[]>([]);
  const [change, setChange] = useState<{ id: string; found: ChangeIn | null } | null>(null);

  useEffect(() => {
    let live = true;
    listPageVersions(itemId)
      .then((page) => live && setStops(stopsOf(page.versions)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [itemId]);

  const index = stops.findIndex((v) => v.id === version.id);
  const previous = index > 0 ? stops[index - 1] : undefined;
  useEffect(() => {
    if (!changeIn || !previous) return;
    let live = true;
    changeIn(previous, version)
      .then((found) => live && setChange({ id: version.id, found }))
      .catch(() => live && setChange({ id: version.id, found: null }));
    return () => {
      live = false;
    };
    // `changeIn` is a closure of the page's overlay; only the pair of versions decides when to compare again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previous?.id, version.id]);

  if (stops.length < 2 || index < 0) return null;
  const found = change?.id === version.id ? change.found : null;
  const span = 100 / (stops.length - 1);
  return (
    <div className="mb-2 flex flex-col gap-1 px-1">
      <div className="flex items-center gap-3">
        <label htmlFor="page-version-scrubber" className="text-xs text-[var(--ink-2)]">
          Version {index + 1} of {stops.length}
        </label>
        <div className="relative flex min-w-0 flex-1 items-center">
          {previous ? (
            <span
              aria-hidden="true"
              data-testid="scrubber-changed"
              style={{ left: `${(index - 1) * span}%`, width: `${span}%` }}
              className="pointer-events-none absolute h-1.5 rounded-full bg-[var(--coral-soft)] opacity-90 ring-1 ring-[var(--coral-line)]"
            />
          ) : null}
          <input
            id="page-version-scrubber"
            type="range"
            min={0}
            max={stops.length - 1}
            step={1}
            value={index}
            aria-valuetext={versionName(version)}
            onChange={(event) => {
              const next = stops[Number(event.target.value)];
              if (next) usePageVersionStore.getState().openPreview(itemId, next);
            }}
            className="relative h-2 min-w-0 flex-1 accent-[var(--coral)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          />
        </div>
      </div>
      {found ? (
        <button
          type="button"
          data-testid="scrubber-change-line"
          disabled={found.blockId === '' || !onJump}
          onClick={() => onJump?.(found.blockId)}
          className="self-start rounded text-left text-xs text-[var(--ink-2)] enabled:hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        >
          <b className="font-semibold text-[var(--coral-ink)]">Changed in v{index + 1}</b>
          {found.removed ? ' · removed ' : ' · '}
          {found.excerpt !== '' ? `“${found.excerpt}”` : 'a block without text'}
        </button>
      ) : null}
    </div>
  );
}
