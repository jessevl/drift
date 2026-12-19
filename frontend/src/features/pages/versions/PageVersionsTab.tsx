/**
 * @file PageVersionsTab.tsx
 * @description The Versions tab of a page: the current version on top, then the snapshots the server took (idle, long sessions, leaving, restore points) and the ones people named, with who edited, the net change in characters, and per row Preview, Compare with current, Name this version, Restore and Delete. "Save version" names the page as it is now.
 *
 * Reuses the file Versions tab's row look. Embedded in the Info panel's Versions page the rows are grouped by day: each shows its time, who and the change, Preview, Compare and Restore on hover, and a selected row opens a card with the name field and the actions. Restoring is immediate: the current page is saved as a version first, and the toast offers Undo.
 * Used by: the side panel's Versions tab (through VersionsPanel).
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { useNavigate } from '@tanstack/react-router';
import { Bookmark, Eye, GitCompare, RotateCcw, Tag as TagIcon, Trash2 } from '@/items/icons/lucide';
import { deletePageVersion, labelPageVersion, saveNamedVersion, type PageVersion } from '@/api/pageVersionsApi';
import { hrefOf } from '@/items/hrefs';
import { ItemName } from '@/items/ui/ItemName';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import type { Item } from '@/items/types';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { usePageVersions } from './usePageVersions';
import { VersionConfirmModal } from '@/items/versions/VersionConfirmModal';
import { restoreWithUndo } from '@/items/versions/restoreWithUndo';
import { versionStamp } from '@/items/versionWords';
import { shownName } from '@/items/registry';
import { closestVersion, formatDelta, groupByDay, textDeltas, versionClock, versionTime, withCurrentRow } from '@/items/versions/versionFormat';
import { VersionLabelField, VersionListRow } from '@/items/versions/VersionListRow';
import { CARD_BUTTON } from '@/items/versions/versionStyles';

// The comparison pulls in the merge view; it loads only when one is opened.
const PageCompare = lazy(() => import('./PageCompare'));

const ACTION =
  'flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40';

interface RowProps {
  version: PageVersion;
  delta: number | undefined;
  /** What the Current row says about itself instead of the delta. */
  note: string;
  focused: boolean;
  previewing: boolean;
  onPreview: () => void;
  /** Absent for items that cannot be compared as text (a whiteboard). */
  onCompare?: () => void;
  /** What the version's count counts. */
  unit: { one: string; many: string };
  onRestore: () => void;
  onDelete: () => void;
  onLabel: (label: string) => void;
}

function VersionRow({ version, delta, note, focused, previewing, onPreview, onCompare, unit, onRestore, onDelete, onLabel }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(version.label);
  const when = versionTime(version.created);
  const who = version.editors.length > 0 ? version.editors : version.createdByName ? [{ id: version.createdBy, name: version.createdByName }] : [];
  const names = who.map((person) => person.name || 'Someone').join(', ');

  const commit = () => {
    setEditing(false);
    if (draft.trim() !== version.label) onLabel(draft.trim());
  };

  return (
    <li
      id={`page-version-${version.id}`}
      data-testid="page-version-row"
      data-version-kind={version.kind}
      aria-current={previewing ? 'true' : undefined}
      className={`rounded-[var(--radius-list)] border bg-[var(--paper-2)] p-3 ${focused ? 'border-[var(--coral)]' : 'border-[var(--line)]'}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-[var(--ink)]" data-testid={version.current ? undefined : 'page-version-time'}>
          {version.current ? 'Current' : when}
        </span>
        {version.current ? (
          <span className="text-xs text-[var(--ink-2)]" data-testid="page-version-time">
            {when}
          </span>
        ) : null}
        {version.kind === 'restore-point' ? <span className="rounded-full bg-[var(--paper-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">Before a restore</span> : null}
        {version.label && !editing ? (
          // The name wraps in the narrow panel rather than being cut off; the tooltip says why it is marked.
          <span className="min-w-0 rounded-[var(--radius-tree)] border border-[var(--coral-line)] bg-[var(--coral-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--coral-ink)] [overflow-wrap:anywhere]" title={`${version.label} · Named versions are kept`}>
            {version.label}
          </span>
        ) : null}
      </div>
      <div className="mt-1 flex items-center gap-2 text-xs text-[var(--ink-2)]">
        <span className="flex -space-x-1.5" aria-hidden="true">
          {who.slice(0, 3).map((person) => (
            <PersonAvatar key={person.id} userId={person.id} name={person.name} />
          ))}
        </span>
        <span className="min-w-0 truncate">{names || 'Someone'}</span>
      </div>
      <p className="mt-0.5 text-xs text-[var(--ink-2)]">
        {version.current && note !== '' ? `${note} · ` : delta === undefined ? '' : `${formatDelta(delta)} · `}
        {version.blocks} {version.blocks === 1 ? unit.one : unit.many}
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
            aria-label={`Name for the version from ${when}`}
            value={draft}
            maxLength={200}
            autoFocus
            placeholder="Name this version"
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
      {version.current ? null : (
        <div className="mt-2 flex items-center gap-0.5">
          <button type="button" aria-label={`Preview the version from ${when}`} title="Preview" onClick={onPreview} className={ACTION}>
            <Eye className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          </button>
          {onCompare ? (
            <button type="button" aria-label={`Compare the version from ${when} with the current page`} title="Compare with current" onClick={onCompare} className={ACTION}>
              <GitCompare className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label={version.label ? `Rename the version from ${when}` : `Name the version from ${when}`}
            title={version.label ? 'Rename' : 'Name this version'}
            onClick={() => {
              setDraft(version.label);
              setEditing(true);
            }}
            className={ACTION}
          >
            <TagIcon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          </button>
          <button type="button" aria-label={`Delete the version from ${when}`} title="Delete" onClick={onDelete} className={ACTION}>
            <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          </button>
          <button type="button" aria-label={`Restore the version from ${when}`} title="Restore" onClick={onRestore} className={`${ACTION} ml-auto`}>
            <RotateCcw className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      )}
    </li>
  );
}

function SaveVersion({ itemId, onSaved }: { itemId: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    // A version saved without a name is named by when it was saved, so the new row and the toast always say which one it is.
    const label = name.trim() || `Saved ${new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    setBusy(true);
    try {
      await saveNamedVersion(itemId, label);
      toastSuccess(name.trim() === '' ? `Version saved as “${label}”` : `Version saved: “${label}”`);
      setName('');
      setOpen(false);
      onSaved();
    } catch {
      toastError('Could not save the version');
    } finally {
      setBusy(false);
    }
  };

  // The button stays where it is once the name field opens: pressed again (or Enter in the field) it saves, with the default name
  // when none was typed, so a second press is never a press that does nothing.
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <button
        type={open ? 'submit' : 'button'}
        disabled={busy}
        onClick={(event) => {
          if (open) return;
          event.preventDefault();
          setOpen(true);
        }}
        className={`flex h-9 flex-none items-center gap-2 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-40 ${open ? 'bg-[var(--coral)] text-[var(--on-coral,#fff)]' : 'border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--hover)]'}`}
      >
        <Bookmark className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        Save version
      </button>
      {open ? (
        <input
          aria-label="Version name"
          autoFocus
          value={name}
          maxLength={200}
          placeholder="Name it, or save as is"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
          className="h-9 min-w-0 flex-1 rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        />
      ) : null}
    </form>
  );
}

/** `embedded`: a section of the Info panel, which has its own Versions row: no heading, name or padding of its own. */
export function PageVersionsTab({ item, embedded = false }: { item: Item; embedded?: boolean }) {
  const navigate = useNavigate();
  const { versions: loadedVersions, next, failed, loadingMore, refresh, loadMore } = usePageVersions(item.id, item.updated);
  const { versions, note: currentNote } = useMemo(() => (loadedVersions ? withCurrentRow(loadedVersions) : { versions: null, note: '' }), [loadedVersions]);
  const preview = usePageVersionStore((s) => s.preview);
  const focus = usePageVersionStore((s) => s.focus);
  // Restore is immediate: the server saves the current page as a version first, and the toast offers Undo.
  const restore = (version: PageVersion) => void restoreWithUndo(item.id, version, () => void refresh());
  const [deleting, setDeleting] = useState<PageVersion | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const comparing = usePageVersionStore((s) => s.comparing);

  const deltas = versions ? textDeltas(versions) : new Map<string, number>();
  const unit = item.type === 'page' ? { one: 'block', many: 'blocks' } : { one: 'element', many: 'elements' };

  // The Activity tab pointed at a time: highlight the snapshot nearest to it, and scroll to it.
  const focusedId = focus && focus.itemId === item.id && versions ? (closestVersion(versions, focus.at)?.id ?? '') : '';
  useEffect(() => {
    if (focusedId) document.getElementById(`page-version-${focusedId}`)?.scrollIntoView({ block: 'center' });
  }, [focusedId]);
  useEffect(() => () => usePageVersionStore.getState().clearFocus(), []);

  const startPreview = (version: PageVersion) => {
    usePageVersionStore.getState().openPreview(item.id, version);
    void navigate({ to: hrefOf(item) });
  };

  const rename = async (version: PageVersion, label: string) => {
    try {
      await labelPageVersion(item.id, version.id, label);
      await refresh();
    } catch {
      toastError('Could not save the name');
    }
  };

  return (
    <div className={embedded ? 'flex flex-col gap-3 p-3' : 'flex flex-col gap-3 px-[18px] pt-[18px] pb-4'}>
      {embedded ? null : (
        <>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Versions</h3>
          <p className="truncate text-sm font-medium text-[var(--ink)]" title={shownName(item.name, item.type)}>
            <ItemName name={item.name} type={item.type} />
          </p>
        </>
      )}
      <SaveVersion itemId={item.id} onSaved={() => void refresh()} />
      {failed ? <p role="alert" className="text-sm text-[var(--ink-2)]">Could not load the versions.</p> : null}
      {versions === null && !failed ? <p role="status" className="text-sm text-[var(--ink-2)]">Loading…</p> : null}
      {versions && embedded ? (
        <div className="flex flex-col gap-1">
          {groupByDay(versions).map((group) => (
            <section key={group.heading + group.versions[0]?.id} aria-label={group.heading} className="flex flex-col">
              <h3 className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{group.heading}</h3>
              <ol className="flex flex-col gap-0.5" aria-label={group.heading}>
                {group.versions.map((version) => {
                  const when = versionTime(version.created);
                  const delta = deltas.get(version.id);
                  const who = (version.editors.length > 0 ? version.editors.map((person) => person.name || 'Someone') : [version.createdByName || 'Someone']).join(', ');
                  const compare = item.type === 'page' && !version.current ? () => usePageVersionStore.getState().openCompare(item.id, version) : undefined;
                  return (
                    <VersionListRow
                      key={version.id}
                      testId="page-version-row"
                      rowId={`page-version-${version.id}`}
                      kind={version.kind}
                      time={versionClock(version.created)}
                      detail={[who, version.kind === 'restore-point' ? 'Before a restore' : '', version.current && currentNote !== '' ? currentNote : delta === undefined ? '' : formatDelta(delta), `${version.blocks} ${version.blocks === 1 ? unit.one : unit.many}`].filter(Boolean).join(' · ')}
                      label={version.label}
                      current={version.current}
                      selected={selectedId === version.id && !version.current}
                      focused={focusedId === version.id}
                      onSelect={() => {
                        if (version.current) return;
                        // Picking a row shows that version over the page as well as its card; picking it again puts the page back.
                        const leaving = selectedId === version.id;
                        setSelectedId(leaving ? '' : version.id);
                        if (!leaving) startPreview(version);
                        else if (preview?.version.id === version.id) usePageVersionStore.getState().closePreview();
                      }}
                      preview={version.current ? undefined : { label: `Preview the version from ${when}`, onClick: () => startPreview(version) }}
                      compare={compare ? { label: `Compare the version from ${when} with the current page`, onClick: compare } : undefined}
                      restore={version.current ? undefined : { label: `Restore the version from ${when}`, onClick: () => restore(version) }}
                    >
                      <VersionLabelField ariaLabel={`Name for the version from ${when}`} value={version.label} placeholder="Name this version" onCommit={(label) => void rename(version, label)} />
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" onClick={() => restore(version)} className={CARD_BUTTON}>
                          Restore this version
                        </button>
                        {compare ? (
                          <button type="button" onClick={compare} className={CARD_BUTTON}>
                            Compare with current
                          </button>
                        ) : null}
                        <button type="button" onClick={() => setDeleting(version)} className={CARD_BUTTON}>
                          Delete this version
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
          {versions.map((version) => (
            <VersionRow
              key={version.id}
              version={version}
              delta={deltas.get(version.id)}
              note={currentNote}
              focused={focusedId === version.id}
              previewing={preview?.itemId === item.id && preview.version.id === version.id}
              onPreview={() => startPreview(version)}
              onCompare={item.type === 'page' ? () => usePageVersionStore.getState().openCompare(item.id, version) : undefined}
              unit={unit}
              onRestore={() => restore(version)}
              onDelete={() => setDeleting(version)}
              onLabel={(label) => void rename(version, label)}
            />
          ))}
        </ol>
      ) : null}
      {versions && versions.length <= 1 ? <p className="text-sm text-[var(--ink-2)]">History starts after the first pause in editing. You can also save a version yourself.</p> : null}
      {next ? (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="h-9 self-start rounded-full border border-[var(--line-2)] px-4 text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-50"
        >
          Show older
        </button>
      ) : null}
      {deleting ? (
        <VersionConfirmModal
          title="Delete this version?"
          message={`The version from ${versionStamp(deleting.created)} will be removed from the history.`}
          detail="This cannot be undone."
          confirmLabel="Delete version"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await deletePageVersion(item.id, deleting.id);
              await refresh();
            } catch {
              toastError('Could not delete the version');
            }
          }}
        />
      ) : null}
      {comparing && comparing.itemId === item.id ? (
        <Suspense fallback={null}>
          <PageCompare itemId={item.id} version={comparing.version} onClose={() => usePageVersionStore.getState().closeCompare()} />
        </Suspense>
      ) : null}
    </div>
  );
}
