/**
 * @file InfoVersions.tsx
 * @description The compact Versions card of the Info panel: a dot timeline of the versions the device has loaded (the current one in coral), the current version and the two before it, and an "All versions" button that drills into the full list inside the panel (VersionsPage). The card never grows with the history. A file shows how many versions it has; a page's history is paged, so its count shows only once every version is loaded (there is no count endpoint).
 * Each earlier version has Preview and Restore, shown on hover or focus. Used by: InfoPanel.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { useRouter } from '@tanstack/react-router';
import { restoreFileVersion } from '@/items/versions/restoreFileVersion';
import { LineIcon } from '@frameer/icons/LineIcon';
import { Eye, RotateCcw } from '@/items/icons/lucide';
import { listVersions } from '@/api/versionsApi';
import type { PageVersion } from '@/api/pageVersionsApi';
import { hrefOf } from '@/items/hrefs';
import { previewFileVersion } from '@/items/versions/previewFileVersion';
import { restoreWithUndo } from '@/items/versions/restoreWithUndo';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { usePageVersions } from '@/features/pages/versions/usePageVersions';
import { versionTime } from '@/items/versions/versionFormat';
import type { Item } from '@/items/types';
import { getTypeDef } from '@/items/registry';
import { parseTime } from '@/lib/format';
import { ROW_LINK } from './infoStyles';
import { timelineDots } from './infoModel';

/** One version as the card shows it. */
interface CardVersion {
  id: string;
  created: string;
  who: string;
  label: string;
  current: boolean;
  /** Absent on the current version. */
  onPreview?: () => void;
  onRestore?: () => void;
}

const HOVER_ACTION =
  'flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** The versions of an uploaded file, newest first; null while loading or when the list fails. */
function useFileVersions(item: Item): { versions: CardVersion[] | null; complete: boolean } {
  const key = `${item.id}:${item.currentVersion}`;
  const [loaded, setLoaded] = useState<{ key: string; versions: CardVersion[] } | null>(null);
  useEffect(() => {
    let live = true;
    // The same restore as the Versions page: it shows at once, the toast offers Undo, and every screen follows. The item's new current version changes the key, which loads this list again.
    listVersions(item.id)
      .then(
        (list) =>
          live &&
          setLoaded({
            key,
            versions: list.map((v, index) => ({
              id: v.id,
              created: v.created,
              who: v.createdByName,
              label: v.label,
              current: v.current,
              ...(v.current
                ? {}
                : {
                    onPreview: () => previewFileVersion(item, v),
                    onRestore: () => void restoreFileVersion({ fileId: item.id, version: v, number: list.length - index, current: list.find((candidate) => candidate.current), onList: () => undefined }),
                  }),
            })),
          }),
      )
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the rows read the item once per version change (the key)
  }, [key, item.id]);
  return { versions: loaded?.key === key ? loaded.versions : null, complete: true };
}

function usePageCardVersions(item: Item): { versions: CardVersion[] | null; complete: boolean; refresh: () => Promise<void> } {
  const router = useRouter();
  const { versions, next, refresh } = usePageVersions(item.id, item.updated);
  const preview = (version: PageVersion) => () => {
    usePageVersionStore.getState().openPreview(item.id, version);
    router.history.push(hrefOf(item));
  };
  return {
    versions: versions
      ? versions.map((v) => ({
          id: v.id,
          created: v.created,
          who: v.createdByName,
          label: v.label,
          current: v.current,
          ...(v.current ? {} : { onPreview: preview(v), onRestore: () => void restoreWithUndo(item.id, v, () => void refresh()) }),
        }))
      : null,
    complete: next === '',
    refresh,
  };
}

function VersionsCard({ versions, complete, onOpen }: { versions: CardVersion[] | null; complete: boolean; onOpen: () => void }) {
  const dots = timelineDots((versions ?? []).map((v) => parseTime(v.created)));
  const recent = (versions ?? []).slice(0, 3);
  return (
    <div data-testid="prop-versions" className="flex flex-col gap-2.5 rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-3 text-[13px]">
      <div className="flex items-center gap-2">
        <LineIcon name="versions" size={18} className="gi-static" style={{ color: 'var(--ink-2)', '--icon-bg': 'var(--paper-2)' } as CSSProperties} />
        <h3 className="font-semibold text-[var(--ink)]">Versions</h3>
        {versions && complete ? <span data-testid="versions-count" className="text-xs text-[var(--ink-2)]">{versions.length}</span> : null}
        <button type="button" onClick={onOpen} className={`${ROW_LINK} ml-auto`}>
          All versions ›
        </button>
      </div>
      {versions && versions.length > 1 ? (
        <div className="relative mx-1 h-3" aria-hidden="true" data-testid="versions-timeline">
          <span className="absolute inset-x-0 top-1/2 h-px bg-[var(--line-2)]" />
          {versions.map((version, index) => (
            <i
              key={version.id}
              style={{ left: `calc(${dots[index] ?? 100}% - ${(dots[index] ?? 100) / 100 * 8}px)` }}
              className={`absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full ${version.current ? 'bg-[var(--coral)]' : 'bg-[var(--ink-3)]'}`}
            />
          ))}
        </div>
      ) : null}
      {versions === null ? <p className="text-[var(--ink-2)]">Loading…</p> : null}
      {recent.length > 0 ? (
        <ol aria-label="Latest versions" className="flex flex-col">
          {recent.map((version) => (
            <li key={version.id} data-testid="version-summary" className="group relative flex min-h-9 items-center gap-2 border-t border-[var(--line)] first:border-t-0">
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${version.current ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink)]'}`}>{versionTime(version.created)}</span>
                <span className="block truncate text-xs text-[var(--ink-2)]">{[version.who, version.label ? `“${version.label}”` : ''].filter(Boolean).join(' · ')}</span>
              </span>
              {version.current ? <span className="rounded-full border border-[var(--coral-line)] bg-[var(--coral-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--coral-ink)]">Current</span> : null}
              {version.onPreview || version.onRestore ? (
                <span className="flex gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                  {version.onPreview ? (
                    <button type="button" aria-label={`Preview the version from ${versionTime(version.created)}`} title="Preview" onClick={version.onPreview} className={HOVER_ACTION}>
                      <Eye className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                    </button>
                  ) : null}
                  {version.onRestore ? (
                    <button type="button" aria-label={`Restore the version from ${versionTime(version.created)}`} title="Restore" onClick={version.onRestore} className={HOVER_ACTION}>
                      <RotateCcw className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                    </button>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function FileCard({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const { versions, complete } = useFileVersions(item);
  return <VersionsCard versions={versions} complete={complete} onOpen={onOpen} />;
}

function PageCard({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const { versions, complete } = usePageCardVersions(item);
  return <VersionsCard versions={versions} complete={complete} onOpen={onOpen} />;
}

export function InfoVersions({ item, onOpen }: { item: Item; onOpen: () => void }) {
  return getTypeDef(item.type).versioned ? <PageCard item={item} onOpen={onOpen} /> : <FileCard item={item} onOpen={onOpen} />;
}
