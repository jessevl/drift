/**
 * @file VersionScrubber.tsx
 * @description The version scrubber under Quick Look's preview: a timeline with a stop per version (oldest left), a handle that drags (or steps with the arrow keys) and a caption "v3 · today, Mila". Moving the handle swaps the preview above to that version; the newest version is the file as it is now. A range input sits invisibly over the drawn track, so dragging, keys and screen readers all work natively. On an older version "Restore this version" acts at once: it makes it current by adding it again as the newest version (the history keeps every version, nothing is deleted), shows the file as it now is and offers Undo in a toast.
 *
 * Used by: QuickLook.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { listVersions, restoreVersion, type FileVersion } from '@/api/versionsApi';
import { RotateCcw } from '@/items/icons/lucide';
import { restoreFileVersion } from '@/items/versions/restoreFileVersion';
import { seedFileContent } from '@/items/preview/useFileSource';
import type { Item } from '@/items/types';
import { itemAsOf, restoredItem, scrubStops, stopCaption, stopPercent } from './versionScrub';

interface ScrubberProps {
  /** The file as it is now. The scrubber keeps this and shows copies of it as of older versions through `onShow`. */
  item: Item;
  /** Shows the item (the file as of a version, or the file itself) in the preview. */
  onShow: (item: Item) => void;
  /** Loads the versions; a parameter so tests can supply them. */
  load?: (fileId: string) => Promise<FileVersion[]>;
  /** Restores a version and returns the new list; a parameter so tests can supply it. */
  restore?: (fileId: string, versionId: string) => Promise<FileVersion[]>;
}

export function VersionScrubber({ item, onShow, load = listVersions, restore = restoreVersion }: ScrubberProps) {
  const [base, setBase] = useState(item);
  const [versions, setVersions] = useState<FileVersion[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [position, setPosition] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    load(base.id)
      .then((list) => live && setVersions(list))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [base.id, load]);

  // Closing the scrubber (or stepping to another file) puts the file back as it is now.
  const scrubbed = useRef(false);
  const show = useRef(onShow);
  useEffect(() => {
    show.current = onShow;
  }, [onShow]);
  useEffect(
    () => () => {
      if (scrubbed.current) show.current(base);
    },
    [base],
  );

  const stops = useMemo(() => scrubStops(versions ?? []), [versions]);
  const last = stops.length - 1;
  const at = position ?? last;
  const stop = stops[at];

  const move = (next: number) => {
    const target = stops[next];
    if (!target) return;
    setPosition(next);
    scrubbed.current = next !== last;
    if (next === last) {
      onShow(base);
      return;
    }
    const shown = itemAsOf(base, target.version);
    seedFileContent(shown, { sha: target.version.sha, mime: shown.mime, size: target.version.size, name: base.name, version: target.version.id, thumbs: {} });
    onShow(shown);
  };

  // Restoring adds the version again as the newest and acts at once: the scrubber moves to it, the preview shows the
  // file as it now is, and the toast's Undo puts the version that was current back.
  const applyList = (list: FileVersion[]) => {
    scrubbed.current = false;
    setVersions(list);
    setPosition(null);
    const next = restoredItem(base, list);
    setBase(next);
    onShow(next);
  };
  const restoreNow = () => {
    if (!stop || at === last) return;
    void restoreFileVersion({ fileId: base.id, version: stop.version, number: stop.number, current: stops[last]?.version, onList: applyList, restore });
  };

  const note = failed ? 'Could not load the versions.' : versions === null ? 'Loading versions…' : stops.length < 2 ? 'This file has only one version so far.' : null;

  return (
    <div role="group" aria-label="Version history" className="w-[min(560px,calc(100%-32px))] flex-none rounded-[18px] bg-white/10 px-5 pb-3 pt-3.5 text-white">
      {note || !stop ? (
        <p className="text-center text-[13px] text-white/70">{note}</p>
      ) : (
        <>
          <div className="relative mx-2.5 h-5">
            <input
              type="range"
              min={0}
              max={last}
              step={1}
              value={at}
              aria-label="Version"
              aria-valuetext={stopCaption(stop, at === last)}
              onChange={(event) => move(Number(event.target.value))}
              className="peer absolute inset-0 m-0 h-full w-full cursor-grab opacity-0 active:cursor-grabbing"
            />
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/[0.16]" />
            <div aria-hidden="true" className="pointer-events-none absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[var(--coral)]" style={{ width: `${stopPercent(at, stops.length)}%` }} />
            {stops.map((s, index) => (
              <span
                key={s.version.id}
                aria-hidden="true"
                className={`pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${index <= at ? 'bg-[var(--coral)]' : 'bg-white/40'}`}
                style={{ left: `${stopPercent(index, stops.length)}%` }}
              />
            ))}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_4px_var(--coral-line)] peer-focus-visible:shadow-[0_0_0_4px_var(--coral)]"
              style={{ left: `${stopPercent(at, stops.length)}%` }}
            />
          </div>
          <div className="mt-2 flex min-h-8 items-center justify-center gap-3">
            <p data-testid="scrub-caption" className="text-center text-[13px] font-semibold tabular-nums">
              {stopCaption(stop, at === last)}
            </p>
            {at !== last ? (
              <button
                type="button"
                onClick={restoreNow}
                className="flex h-8 items-center gap-1.5 rounded-full bg-[var(--coral-strong)] px-3.5 text-[13px] font-semibold text-[var(--color-button-primary-text)] hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                Restore this version
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
