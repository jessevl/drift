/**
 * @file PageCompare.tsx
 * @description A version of a page next to the current page as text, in CodeMirror's merge view (version on the left, current on the right, changed lines marked), with a one-line count of the blocks that changed, were removed, or were added since, and a Copy text button for the older version's text (a block of the old version is also selectable on its own). Both sides are read-only.
 *
 * The text comes from the server's block-per-line output, so the diff shows what search sees. The block counts are computed by
 * `runBlockDiff`, and the text diff itself comes from `runTextDiff` (a worker for big pages, with no time limit), so a large page is compared completely. Lazy loaded by the Versions tab, so `@codemirror/merge` is only downloaded when a comparison is opened.
 * Used by: PageVersionsTab.
 */
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@frameer/components';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { MergeView } from '@codemirror/merge';
import { CURRENT_VERSION_ID, fetchVersionDoc, fetchVersionText, type PageVersion } from '@/api/pageVersionsApi';
import { codeTheme } from '@/items/preview/viewers/codeTheme';
import { runBlockDiff } from './blockDiffRunner';
import { mergeDiffConfig, runTextDiff } from './textDiffRunner';
import type { BlockDiff } from './versionBlocks';
import { versionStamp } from '@/items/versionWords';
import { copyText } from '@/items/sharing/sharingFormat';
import { versionName } from '@/items/versions/versionFormat';

interface Loaded {
  texts: [string, string];
  diff: BlockDiff;
  /** The exact text changes, computed off the main thread for big pages. */
  config: ReturnType<typeof mergeDiffConfig>;
}

export default function PageCompare({ itemId, version, onClose }: { itemId: string; version: PageVersion; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([
      fetchVersionText(itemId, version.id),
      fetchVersionText(itemId, CURRENT_VERSION_ID),
      fetchVersionDoc(itemId, version.id),
      fetchVersionDoc(itemId, CURRENT_VERSION_ID),
    ])
      .then(async ([older, newer, olderDoc, newerDoc]) => {
        const [diff, changes] = await Promise.all([runBlockDiff(olderDoc, newerDoc), runTextDiff(older, newer)]);
        if (live) setLoaded({ texts: [older, newer], diff, config: mergeDiffConfig(older, newer, changes) });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [itemId, version.id]);

  useEffect(() => {
    const parent = host.current;
    if (!parent || !loaded) return;
    const extensions = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, codeTheme];
    const merge = new MergeView({
      a: { doc: loaded.texts[0], extensions },
      b: { doc: loaded.texts[1], extensions },
      parent,
      highlightChanges: true,
      gutter: true,
      diffConfig: loaded.config,
    });
    return () => merge.destroy();
  }, [loaded]);

  const counts = loaded
    ? [
        loaded.diff.changed.length > 0 ? `${loaded.diff.changed.length} changed` : '',
        loaded.diff.onlyInVersion.length > 0 ? `${loaded.diff.onlyInVersion.length} removed since` : '',
        loaded.diff.onlyInCurrent.length > 0 ? `${loaded.diff.onlyInCurrent.length} added since` : '',
      ].filter(Boolean)
    : [];

  return (
    <Modal isOpen onClose={onClose} title="Compare with the current page" size="xl" mobileFullScreen>
      <div className="flex flex-col gap-2" data-testid="page-compare">
        <div className="grid grid-cols-2 gap-3 text-[13px] font-medium text-[var(--ink)]">
          <p className="flex min-w-0 items-center gap-2">
            {/* The whole name and time, wrapped: a cut-off "Saved Dec 12, 04:25 PM · 1…" hid which version this is. */}
            <span className="min-w-0 [overflow-wrap:anywhere]">{version.label !== '' ? `${version.label} · ${versionStamp(version.created)}` : `Version from ${versionName(version)}`}</span>
            {loaded ? (
              <button
                type="button"
                onClick={() => void copyText(loaded.texts[0], 'Text of this version')}
                className="flex-none rounded-full px-2.5 py-1 text-xs font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              >
                Copy text
              </button>
            ) : null}
          </p>
          <p>Current page</p>
        </div>
        {failed ? (
          <p role="alert" className="py-10 text-center text-sm text-[var(--ink-2)]">
            The versions could not be loaded.
          </p>
        ) : loaded === null ? (
          <p role="status" aria-busy="true" className="py-10 text-center text-sm text-[var(--ink-2)]">
            Loading…
          </p>
        ) : (
          <>
            <p data-testid="page-compare-summary" className="text-xs text-[var(--ink-2)]">
              {counts.length > 0 ? `Blocks: ${counts.join(', ')}.` : 'The text and blocks are the same.'}
            </p>
            <div ref={host} className="max-h-[60vh] overflow-auto rounded-[6px] border border-[var(--line)] bg-[var(--paper)]" />
          </>
        )}
      </div>
    </Modal>
  );
}
