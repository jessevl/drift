/**
 * @file SnapshotView.tsx
 * @description A snapshot of a page rendered read-only by the page's own editor (a lazy chunk: page-editor/SnapshotPage), with a left rule on the blocks that differ from the current page (coral: changed since; green: no longer on the page). Images resolve through the normal asset path, which the server allows for assets an old version mentions.
 *
 * Used by: SnapshotOverlay.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { CURRENT_VERSION_ID, fetchVersionDoc, type PageVersion } from '@/api/pageVersionsApi';
import { EditorLines } from '@/items/ui/EditorLines';
import { PageEditorProvider } from '@/editor/PageEditorContext';
import { parseContent } from '@/editor/setup/content';
import { runBlockDiff } from './blockDiffRunner';
import type { BlockDiff } from './versionBlocks';
import '@/editor/editor.css';

/** The page editor's read-only page. */
const SnapshotPage = lazy(() => import('@/page-editor/SnapshotPage').then((m) => ({ default: m.SnapshotPage })));

function Editor({ itemId, doc, diff }: { itemId: string; doc: Record<string, unknown>; diff: BlockDiff | null }) {
  const area = useRef<HTMLDivElement>(null);
  // Damaged content throws here; the overlay's boundary-free path shows the message instead.
  const parsed = useMemo(() => {
    try {
      return { value: parseContent(doc), error: null };
    } catch (error) {
      return { value: null, error: error instanceof Error ? error.message : 'This version cannot be shown.' };
    }
  }, [doc]);

  // Mark the differing blocks once they are in the DOM.
  useEffect(() => {
    const root = area.current;
    if (!root || !diff) return;
    const mark = (ids: string[], kind: 'changed' | 'removed') => {
      for (const id of ids) root.querySelector(`[data-yoopta-block-id="${CSS.escape(id)}"]`)?.setAttribute('data-version-mark', kind);
    };
    const apply = () => {
      mark(diff.changed, 'changed');
      mark(diff.onlyInVersion, 'removed');
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [diff]);

  if (!parsed.value) {
    return (
      <p role="alert" className="py-8 text-center text-sm text-[var(--ink-2)]">
        {parsed.error}
      </p>
    );
  }
  return (
    <PageEditorProvider pageId={itemId}>
      <div ref={area} data-testid="snapshot-view" className="snapshot-view relative min-h-[160px]">
        <Suspense fallback={<EditorLines />}>
          <SnapshotPage itemId={itemId} doc={doc} />
        </Suspense>
      </div>
    </PageEditorProvider>
  );
}

/** Loads a snapshot and the current page, renders the snapshot, and reports which blocks differ (also through `onDiff`, for the overlay's legend). */
export function SnapshotView({ itemId, version, onDiff }: { itemId: string; version: PageVersion; onDiff?: (diff: BlockDiff) => void }) {
  const [loaded, setLoaded] = useState<{ id: string; doc: Record<string, unknown>; diff: BlockDiff | null } | null>(null);
  const [failedId, setFailedId] = useState('');
  const failed = failedId === version.id;

  useEffect(() => {
    let live = true;
    Promise.all([fetchVersionDoc(itemId, version.id), fetchVersionDoc(itemId, CURRENT_VERSION_ID)])
      .then(async ([doc, current]) => {
        if (live) setLoaded({ id: version.id, doc, diff: null });
        const diff = await runBlockDiff(doc, current);
        if (!live) return;
        setLoaded({ id: version.id, doc, diff });
        onDiff?.(diff);
      })
      .catch(() => live && setFailedId(version.id));
    return () => {
      live = false;
    };
    // onDiff is a callback of the overlay and only reports; a new identity must not reload the snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, version.id]);

  if (failed) {
    return (
      <p role="alert" className="py-8 text-center text-sm text-[var(--ink-2)]">
        This version could not be loaded. It may have been removed from the history.
      </p>
    );
  }
  if (!loaded || loaded.id !== version.id) {
    return (
      <p role="status" aria-busy="true" className="py-8 text-center text-sm text-[var(--ink-2)]">
        Loading the version…
      </p>
    );
  }
  return <Editor key={version.id} itemId={itemId} doc={loaded.doc} diff={loaded.diff} />;
}
