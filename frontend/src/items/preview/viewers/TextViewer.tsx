/**
 * @file TextViewer.tsx
 * @description Text, code, JSON and logs in a read-only CodeMirror 6 editor with syntax colors from the Drift tokens. Only the first megabyte is fetched (a Range request); "Load more" appends the next one, so a huge log never fills memory. The compact mode shows the first lines without gutters.
 * Used by: the preview registry; MarkdownViewer's source toggle.
 *
 * JSON gets two display-only touches once it is fully loaded: a minified single line is pretty-printed, and a document over 5,000 lines starts with its blocks at level 3 and deeper folded.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { codeFolding, foldEffect, foldGutter, syntaxHighlighting } from '@codemirror/language';
import { codeHighlight, codeTheme, languageFor } from './codeTheme';
import { formatBytes } from '@/lib/format';
import type { ViewerProps } from '../registry';
import { ViewerLoading, ViewerMessage } from './shared';
import { fetchRange, OUTLINED_LINK } from './helpers';
import { deepFoldRanges, FOLD_ABOVE_LINES, prettyIfMinified } from './jsonView';

const CHUNK = 1 << 20;
const COMPACT_CHUNK = 16 << 10;

interface Loaded {
  text: string;
  /** Bytes read so far. */
  read: number;
  total: number | null;
}

export function TextViewer({ item, source, mode }: ViewerProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const decoder = useRef(new TextDecoder('utf-8'));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const compact = mode === 'compact';
  const json = /\.json$/i.test(item.name);

  // The first chunk.
  useEffect(() => {
    const abort = new AbortController();
    decoder.current = new TextDecoder('utf-8');
    const limit = compact ? COMPACT_CHUNK : CHUNK;
    fetchRange(source.url, 0, limit, abort.signal).then(
      ({ bytes, total }) => setLoaded({ text: decoder.current.decode(bytes, { stream: true }), read: bytes.length, total: total ?? source.size }),
      () => !abort.signal.aborted && setFailed(true),
    );
    return () => abort.abort();
  }, [source.url, source.size, compact]);

  const loadMore = () => {
    if (!loaded) return;
    setMore(true);
    fetchRange(source.url, loaded.read, loaded.read + CHUNK, new AbortController().signal).then(
      ({ bytes }) => {
        setLoaded({ ...loaded, text: loaded.text + decoder.current.decode(bytes, { stream: true }), read: loaded.read + bytes.length });
        setMore(false);
      },
      () => {
        setMore(false);
        setFailed(true);
      },
    );
  };

  // The editor is created once the first chunk is there; later chunks are appended to it.
  const ready = loaded !== null;
  useEffect(() => {
    const parent = host.current;
    if (!parent || !ready) return;
    let live = true;
    void languageFor(item.name).then((language) => {
      if (!live) return;
      const extensions = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, syntaxHighlighting(codeHighlight), codeTheme, ...(compact ? [] : [lineNumbers()]), ...(json && !compact ? [codeFolding(), foldGutter()] : []), ...(language ? [language] : [])];
      view.current = new EditorView({ parent, state: EditorState.create({ doc: '', extensions }) });
      // The text is put in by the effect below, which also runs for this first chunk.
      setEditorReady(true);
    });
    return () => {
      live = false;
      view.current?.destroy();
      view.current = null;
      setEditorReady(false);
    };
  }, [ready, item.name, compact, json]);

  const complete = loaded !== null && loaded.total !== null && loaded.read >= loaded.total;
  const text = useMemo(() => {
    const raw = loaded?.text ?? '';
    return json && complete ? (prettyIfMinified(raw) ?? raw) : raw;
  }, [loaded?.text, json, complete]);
  useEffect(() => {
    const current = view.current;
    if (!current || !editorReady) return;
    const have = current.state.doc.length;
    if (text.length > have && text.startsWith(current.state.doc.toString())) current.dispatch({ changes: { from: have, insert: text.slice(have) } });
    else if (text.length !== have) current.dispatch({ changes: { from: 0, to: have, insert: text } });
    // A long JSON document opens with its deep blocks folded; the gutter unfolds them.
    if (json && !compact && complete && current.state.doc.lines > FOLD_ABOVE_LINES) {
      current.dispatch({ effects: deepFoldRanges(text).map((range) => foldEffect.of(range)) });
    }
  }, [text, editorReady, json, compact, complete]);

  if (failed) return <ViewerMessage source={source}>This file can’t be read here.</ViewerMessage>;
  if (!loaded) return <ViewerLoading />;
  const rest = loaded.total !== null ? loaded.total - loaded.read : 0;

  return (
    <div className={`flex w-full flex-col ${compact ? 'max-h-[220px] overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-2' : 'h-full rounded-[6px] bg-[var(--paper)]'}`} data-testid="viewer-text">
      <div ref={host} className={compact ? 'min-h-0 flex-1 overflow-hidden' : 'min-h-0 flex-1 overflow-hidden px-1 py-2'} />
      {!compact && rest > 0 ? (
        <div className="flex flex-none items-center justify-center gap-3 border-t border-[var(--line)] py-2 text-[13px] text-[var(--ink-2)]">
          Showing the first {formatBytes(loaded.read)} of {formatBytes(loaded.total ?? 0)}
          <button type="button" onClick={loadMore} disabled={more} className={OUTLINED_LINK}>
            {more ? 'Loading…' : 'Load more'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
