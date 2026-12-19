/**
 * @file VersionsTab.tsx
 * @description The Versions list of the side panel (a tab, or a section of the Info panel when `embedded`): the history of the selected (or open) file with author, date and size, and per version Preview, Download, Restore and a label that keeps it forever.
 *
 * Restoring never rewrites history: it adds a new version on the old content. Preview opens Quick Look on that version
 * The list reloads when the file's current version changes (an upload, a restore elsewhere). Embedded (the Info panel's Versions page) the rows are grouped by day with Preview and Restore on hover, and a selected row opens a card with its label field, Restore, Compare and Download.
 * Used by: the side panel (registered in SidePanel.tsx).
 */
import { Suspense, useCallback, useEffect, useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { Download, Eye, GitCompare, History, RotateCcw, Tag as TagIcon } from '@/items/icons/lucide';
import { downloadOne } from '@/api/downloadApi';
import { labelVersion, listVersions, type FileVersion } from '@/api/versionsApi';
import { ItemName } from '@/items/ui/ItemName';
import { formatBytes, relativeTime } from '@/lib/format';
import { useSubjectItem } from '@/app/shell/panels/useSubjectItem';
import { needsDecodedVariant, viewerIdFor } from '@/items/preview/viewerIds';
import type { Item } from '@/items/types';
import { restoreFileVersion } from '@/items/versions/restoreFileVersion';
import { previewFileVersion } from '@/items/versions/previewFileVersion';
import { exactTime, groupByDay, sizeChange, versionClock } from '@/items/versions/versionFormat';
import { VersionLabelField, VersionListRow } from '@/items/versions/VersionListRow';
import { CARD_BUTTON } from '@/items/versions/versionStyles';
import { useQuickLookStore } from '@/stores/quickLookStore';
import type { CompareKind } from './VersionCompare';
import { VersionCompareLazy } from './compareChunk';

// The comparison pulls in the merge view; it loads only when one is opened.

const ACTION =
  'flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40';

interface RowProps {
  version: FileVersion;
  number: number;
  busy: boolean;
  onPreview: () => void;
  onDownload: () => void;
  onRestore: () => void;
  onLabel: (label: string) => void;
  /** Text files can be compared: the row then carries a checkbox. */
  picked?: boolean | undefined;
  onPick?: (() => void) | undefined;
}

function VersionRow({ version, number, busy, onPreview, onDownload, onRestore, onLabel, picked, onPick }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(version.label);
  const who = version.createdByName || 'Someone';

  const commit = () => {
    setEditing(false);
    if (draft.trim() !== version.label) onLabel(draft.trim());
  };

  return (
    <li className="rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper-2)] p-3" data-testid="version-row">
      <div className="flex items-center gap-2">
        {onPick ? <input type="checkbox" aria-label={`Select version ${number} to compare`} checked={picked === true} onChange={onPick} className="h-4 w-4 accent-[var(--coral)]" /> : null}
        <span className="text-sm font-semibold text-[var(--ink)]">Version {number}</span>
        {version.current ? (
          <span className="rounded-full border border-[var(--coral-line)] bg-[var(--coral-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--coral-ink)]">Current</span>
        ) : null}
        {version.label && !editing ? (
          <span className="min-w-0 truncate rounded-full bg-[var(--paper-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]" title="Kept forever">
            {version.label}
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 text-xs text-[var(--ink-2)]">
        {who} · {relativeTime(version.created)} · {formatBytes(version.size)}
      </p>
      {editing ? (
        <form
          className="mt-2"
          onSubmit={(event) => {
            event.preventDefault();
            commit();
          }}
        >
          <input
            aria-label={`Label for version ${number}`}
            value={draft}
            maxLength={200}
            autoFocus
            placeholder="Label (kept forever)"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setDraft(version.label);
                setEditing(false);
              }
            }}
            className="h-8 w-full rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          />
        </form>
      ) : null}
      <div className="mt-2 flex items-center gap-0.5">
        <button type="button" aria-label={`Preview version ${number}`} title="Preview" onClick={onPreview} className={ACTION}>
          <Eye className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
        <button type="button" aria-label={`Download version ${number}`} title="Download" onClick={onDownload} className={ACTION}>
          <Download className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={version.label ? `Edit the label of version ${number}` : `Label version ${number}`}
          title={version.label ? 'Edit label' : 'Label (keeps it forever)'}
          onClick={() => {
            setDraft(version.label);
            setEditing(true);
          }}
          className={ACTION}
        >
          <TagIcon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
        {version.current ? null : (
          <button type="button" aria-label={`Restore version ${number}`} title="Restore" disabled={busy} onClick={onRestore} className={`${ACTION} ml-auto`}>
            <RotateCcw className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}

export function VersionsTab({ embedded = false }: { embedded?: boolean }) {
  const item = useSubjectItem();
  // What was loaded, and for which file and current version: anything else is stale and shows as loading.
  const [loaded, setLoaded] = useState<{ key: string; list: FileVersion[] | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [selectedId, setSelectedId] = useState('');

  const fileId = item?.type === 'file' ? item.id : null;
  const key = fileId ? `${fileId}:${item?.currentVersion ?? ''}` : '';
  const versions = loaded?.key === key ? loaded.list : null;
  const failed = loaded?.key === key && loaded.list === null;
  const setVersions = (list: FileVersion[]) => setLoaded({ key, list });

  useEffect(() => {
    if (!fileId) return;
    let live = true;
    listVersions(fileId)
      .then((list) => live && setLoaded({ key, list }))
      .catch(() => live && setLoaded({ key, list: null }));
    return () => {
      live = false;
    };
  }, [fileId, key]);

  const run = useCallback(
    async (action: () => Promise<FileVersion[]>, success: string | null, failure: string) => {
      setBusy(true);
      try {
        setVersions(await action());
        if (success) toastSuccess(success);
      } catch {
        toastError(failure);
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setVersions only closes over the key
    [key],
  );

  // Restoring acts at once and the toast offers Undo: it only adds the old version again as the newest.
  const restoreNow = (version: FileVersion, number: number) => {
    if (!fileId || busy) return;
    setBusy(true);
    void restoreFileVersion({ fileId, version, number, current: versions?.find((candidate) => candidate.current), onList: setVersions }).finally(() => setBusy(false));
  };

  // Every file can be compared: text in the merge view, pictures side by side, anything else by what changed.
  const comparable = item !== undefined;
  const toggle = (id: string) => setPicked((current) => (current.includes(id) ? current.filter((v) => v !== id) : [...current.slice(-1), id]));

  const compareBar =
    comparable && versions && versions.length > 1 ? (
      <div className="flex items-center gap-2" data-testid="compare-bar">
        <button
          type="button"
          disabled={picked.length !== 2}
          onClick={() => setComparing(true)}
          className="flex h-9 flex-none items-center gap-2 rounded-full border border-[var(--line-2)] px-4 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-40"
        >
          <GitCompare className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          Compare selected
        </button>
        <span className="min-w-0 text-[12.5px] text-[var(--ink-2)]" aria-live="polite">
          {picked.length === 2 ? '2 picked' : picked.length === 1 ? 'Pick one more' : 'Tick two to compare'}
        </span>
      </div>
    ) : null;

  if (!item) return <p className="p-[18px] text-sm text-[var(--ink-2)]">Select a file to see its versions.</p>;
  if (!fileId) return <p className="p-[18px] text-sm text-[var(--ink-2)]">Versions are kept for uploaded files.</p>;

  return (
    <div className={embedded ? 'flex flex-col gap-3 p-3' : 'flex flex-col gap-3 px-[18px] pt-[18px] pb-4'}>
      {embedded ? null : (
        <>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Versions</h3>
          <p className="truncate text-sm font-medium text-[var(--ink)]" title={item.name}>
            <ItemName name={item.name} type={item.type} context="drive" />
          </p>
        </>
      )}
      {failed ? <p className="text-sm text-[var(--ink-2)]">Could not load the versions.</p> : null}
      {versions === null && !failed ? <p className="text-sm text-[var(--ink-2)]">Loading…</p> : null}
      {versions && embedded ? (
        <div className="flex flex-col gap-1">
          {compareBar}
          {groupByDay(versions).map((group) => (
            <section key={group.heading + group.versions[0]?.id} aria-label={group.heading} className="flex flex-col">
              <h3 className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{group.heading}</h3>
              <ol className="flex flex-col gap-0.5" aria-label={group.heading}>
                {group.versions.map((version) => {
                  const number = versions.length - versions.indexOf(version);
                  const current = versions.find((candidate) => candidate.current);
                  return (
                    <VersionListRow
                      key={version.id}
                      testId="version-row"
                      heading={`Version ${number}`}
                      time={versionClock(version.created)}
                      exact={exactTime(version.created)}
                      detail={`${version.createdByName || 'Someone'} · ${versionClock(version.created)}`}
                      meta={sizeMeta(versions, version)}
                      pick={comparable ? { label: `Pick version ${number} to compare`, checked: picked.includes(version.id), onChange: () => toggle(version.id) } : undefined}
                      label={version.label}
                      current={version.current}
                      selected={selectedId === version.id}
                      onSelect={() => setSelectedId((id) => (id === version.id ? '' : version.id))}
                      preview={{ label: `Preview version ${number}`, onClick: () => previewFileVersion(item, version) }}
                      restore={version.current ? undefined : { label: `Restore version ${number}`, onClick: () => restoreNow(version, number) }}
                    >
                      <VersionLabelField
                        ariaLabel={`Label for version ${number}`}
                        value={version.label}
                        placeholder="Label (kept forever)"
                        onCommit={(label) => void run(() => labelVersion(fileId, version.id, label), null, 'Could not save the label')}
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {version.current ? null : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => restoreNow(version, number)}
                            className={CARD_BUTTON}
                          >
                            Restore this version
                          </button>
                        )}
                        {comparable && current && !version.current ? (
                          <button
                            type="button"
                            onClick={() => {
                              setPicked([version.id, current.id]);
                              setComparing(true);
                            }}
                            className={CARD_BUTTON}
                          >
                            Compare with current
                          </button>
                        ) : null}
                        <button type="button" aria-label={`Download version ${number}`} onClick={() => downloadOne(fileId, version.id)} className={CARD_BUTTON}>
                          Download
                        </button>
                      </div>
                    </VersionListRow>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      ) : versions ? (
        <ol className="flex flex-col gap-2" aria-label="Versions">
          {versions.map((version, index) => (
            <VersionRow
              key={version.id}
              version={version}
              number={versions.length - index}
              busy={busy}
              onPreview={() => previewFileVersion(item, version)}
              onDownload={() => downloadOne(fileId, version.id)}
              onRestore={() => restoreNow(version, versions.length - index)}
              onLabel={(label) => void run(() => labelVersion(fileId, version.id, label), null, 'Could not save the label')}
              picked={comparable ? picked.includes(version.id) : undefined}
              onPick={comparable ? () => toggle(version.id) : undefined}
            />
          ))}
        </ol>
      ) : null}
      {versions && versions.length > 1 ? (
        <button
          type="button"
          onClick={() => useQuickLookStore.getState().openFor([item], item.id, { history: true })}
          className="flex h-9 items-center gap-2 self-start rounded-full border border-[var(--line-2)] px-4 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <History className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          Scrub through versions
        </button>
      ) : null}
      {!embedded ? compareBar : null}
      {comparing && versions && picked.length === 2 ? <CompareHost item={item} versions={versions} picked={picked} onClose={() => setComparing(false)} /> : null}
    </div>
  );
}

/** "119 B · +12 B · 3 hours ago": the size, how it changed against the version before (the oldest has nothing before it) and how long ago. */
function sizeMeta(versions: readonly FileVersion[], version: FileVersion): string {
  const before = versions[versions.indexOf(version) + 1];
  const change = before ? sizeChange(version.size - before.size) : 'First version';
  return `${formatBytes(version.size)} · ${change} · ${relativeTime(version.created)}`;
}

/** How a file's versions are compared: text and Markdown by lines, pictures the browser can decode side by side, the rest by their facts. */
function compareKindOf(item: Pick<Item, 'name' | 'mime'>): CompareKind {
  const viewer = viewerIdFor(item);
  if (viewer === 'text' || viewer === 'markdown') return 'text';
  return viewer === 'image' && !needsDecodedVariant(item) ? 'image' : 'facts';
}

/** Opens the comparison with the older of the two picked versions on the left. */
function CompareHost({ item, versions, picked, onClose }: { item: Item; versions: FileVersion[]; picked: string[]; onClose: () => void }) {
  // The list is newest first, and version numbers count up from the oldest.
  const entries = versions.map((version, index) => ({ version, number: versions.length - index })).filter((entry) => picked.includes(entry.version.id)).sort((a, b) => a.number - b.number);
  const [older, newer] = entries;
  if (!older || !newer) return null;
  return (
    <Suspense fallback={null}>
      <VersionCompareLazy name={item.name} kind={compareKindOf(item)} older={older} newer={newer} onClose={onClose} />
    </Suspense>
  );
}
