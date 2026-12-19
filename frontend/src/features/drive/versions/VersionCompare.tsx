/**
 * @file VersionCompare.tsx
 * @description Two versions of a file side by side, older on the left, each headed by who saved it, when and how big it is. Text and Markdown open in CodeMirror's merge view with the changed lines marked; pictures show the two pictures next to each other; any other kind says what changed (size, who, when) because its content cannot be shown. Both sides are read-only.
 *
 * Lazy loaded by the Versions tab, so `@codemirror/merge` is only downloaded when a comparison is opened.
 * Used by: the side panel's Versions tab.
 */
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@frameer/components';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { syntaxHighlighting } from '@codemirror/language';
import { MergeView } from '@codemirror/merge';
import { fetchBlobTokens } from '@/api/blobsApi';
import type { FileVersion } from '@/api/versionsApi';
import { formatBytes } from '@/lib/format';
import { versionClock } from '@/items/versions/versionFormat';
import { codeHighlight, codeTheme, languageFor } from '@/items/preview/viewers/codeTheme';

/** Text files above this size are not compared in the browser. */
const COMPARE_LIMIT_BYTES = 2 * 1024 * 1024;

async function fetchVersionText(sha: string): Promise<string> {
  const token = (await fetchBlobTokens([sha]))[sha];
  if (!token) throw new Error('No access to this version');
  const response = await fetch(`/api/blobs/${sha}?t=${encodeURIComponent(token)}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

/** How the two versions are shown: the merge view, the two pictures, or only what changed in the facts. */
export type CompareKind = 'text' | 'image' | 'facts';

interface VersionCompareProps {
  name: string;
  kind: CompareKind;
  /** The older version first. */
  older: { version: FileVersion; number: number };
  newer: { version: FileVersion; number: number };
  onClose: () => void;
}

function TextBody({ name, older, newer }: Pick<VersionCompareProps, 'name' | 'older' | 'newer'>) {
  const host = useRef<HTMLDivElement>(null);
  const [texts, setTexts] = useState<[string, string] | null>(null);
  const [failed, setFailed] = useState(false);
  const tooLarge = older.version.size > COMPARE_LIMIT_BYTES || newer.version.size > COMPARE_LIMIT_BYTES;
  const problem = tooLarge ? 'These versions are too large to compare here. Download them instead.' : failed ? 'The versions could not be loaded.' : null;

  useEffect(() => {
    if (tooLarge) return;
    let live = true;
    Promise.all([fetchVersionText(older.version.sha), fetchVersionText(newer.version.sha)]).then(
      (pair) => live && setTexts(pair),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [older.version, newer.version, tooLarge]);

  useEffect(() => {
    const parent = host.current;
    if (!parent || !texts) return;
    let live = true;
    let merge: MergeView | null = null;
    void languageFor(name).then((language) => {
      if (!live) return;
      const extensions = [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.lineWrapping,
        lineNumbers(),
        syntaxHighlighting(codeHighlight),
        codeTheme,
        ...(language ? [language] : []),
      ];
      merge = new MergeView({ a: { doc: texts[0], extensions }, b: { doc: texts[1], extensions }, parent, highlightChanges: true, gutter: true });
    });
    return () => {
      live = false;
      merge?.destroy();
    };
  }, [texts, name]);

  return problem ? (
    <p role="alert" className="py-10 text-center text-sm text-[var(--ink-2)]">
      {problem}
    </p>
  ) : texts === null ? (
    <p role="status" aria-busy="true" className="py-10 text-center text-sm text-[var(--ink-2)]">
      Loading…
    </p>
  ) : (
    <div ref={host} className="max-h-[68vh] overflow-auto rounded-[6px] border border-[var(--line)] bg-[var(--paper)]" />
  );
}

/** The two pictures next to each other, each fitted to its half. */
function ImageBody({ older, newer }: Pick<VersionCompareProps, 'older' | 'newer'>) {
  const [urls, setUrls] = useState<[string, string] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetchBlobTokens([older.version.sha, newer.version.sha]).then(
      (tokens) => {
        const [a, b] = [tokens[older.version.sha], tokens[newer.version.sha]];
        if (!live) return;
        if (!a || !b) setFailed(true);
        else setUrls([`/api/blobs/${older.version.sha}?t=${encodeURIComponent(a)}`, `/api/blobs/${newer.version.sha}?t=${encodeURIComponent(b)}`]);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [older.version.sha, newer.version.sha]);
  if (failed) return <p role="alert" className="py-10 text-center text-sm text-[var(--ink-2)]">The versions could not be loaded.</p>;
  if (!urls) return <p role="status" aria-busy="true" className="py-10 text-center text-sm text-[var(--ink-2)]">Loading…</p>;
  return (
    <div className="grid grid-cols-2 gap-3">
      {urls.map((url, index) => (
        <div key={url} className="flex h-[min(66vh,620px)] items-center justify-center overflow-hidden rounded-[6px] border border-[var(--line)] bg-[var(--paper-2)]">
          <img src={url} alt={`Version ${index === 0 ? older.number : newer.number}`} className="max-h-full max-w-full object-contain" />
        </div>
      ))}
    </div>
  );
}

/** What changed when the content cannot be shown: size, who and when, in words. */
function changeSummary(older: VersionCompareProps['older'], newer: VersionCompareProps['newer']): string {
  const delta = newer.version.size - older.version.size;
  const size = delta === 0 ? 'The size is the same' : `${formatBytes(Math.abs(delta))} ${delta > 0 ? 'bigger' : 'smaller'}`;
  const who = older.version.createdByName === newer.version.createdByName ? 'by the same person' : `by ${newer.version.createdByName || 'someone else'}`;
  return `Version ${newer.number} is ${size} than version ${older.number}, saved ${who}.`.replace('The size is the same than', 'Same size as');
}

export default function VersionCompare({ name, kind, older, newer, onClose }: VersionCompareProps) {
  return (
    <Modal isOpen onClose={onClose} title={`Compare versions of ${name}`} size="4xl" mobileFullScreen>
      <div className="flex flex-col gap-2" data-testid="version-compare">
        <div className="grid grid-cols-2 gap-3 text-[13px] text-[var(--ink)]">
          {[older, newer].map((entry) => (
            <div key={entry.number} className="flex flex-col">
              <p className="font-medium">Version {entry.number}</p>
              <p className="text-xs text-[var(--ink-2)]">
                {entry.version.createdByName || 'Someone'} · {versionClock(entry.version.created)} · {formatBytes(entry.version.size)}
              </p>
            </div>
          ))}
        </div>
        {kind === 'text' ? <TextBody name={name} older={older} newer={newer} /> : kind === 'image' ? <ImageBody older={older} newer={newer} /> : <p className="py-8 text-center text-sm text-[var(--ink)]">{changeSummary(older, newer)}</p>}
      </div>
    </Modal>
  );
}
