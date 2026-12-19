/**
 * @file MarkdownViewer.tsx
 * @description Markdown rendered with `marked` and then sanitized with DOMPurify (scripts, event handlers and `javascript:` links are stripped, so HTML inside a Markdown file cannot run), with a toggle to the source in the text viewer. Task lists show read-only checkboxes, footnotes link to their notes and back, and relative images are looked up through the folder tree from the file's own folder. The compact mode renders the start of the file.
 * Used by: the preview registry.
 */
import { lazy, Suspense, useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Code, Eye } from '@/items/icons/lucide';
import type { ViewerProps } from '../registry';
import { ViewerLoading, ViewerMessage } from './shared';
import { fetchRange } from './helpers';
import { relativeImageSources, relativePathOf, renderMarkdown, rewriteImages, type RelativePath } from './markdownRender';
import { relativeUrls } from './siblingFiles';

const TextViewer = lazy(() => import('./TextViewer').then((m) => ({ default: m.TextViewer })));

const LIMIT = 2 << 20;
const COMPACT_LIMIT = 16 << 10;

const BODY =
  'text-[14.5px] leading-[1.65] text-[var(--ink)] break-words [&_a]:text-[var(--coral-ink)] [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--line-2)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--ink-2)] ' +
  '[&_code]:rounded [&_code]:bg-[var(--paper-3)] [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:mb-3 [&_h1]:mt-5 [&_h1]:text-[26px] [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-5 [&_h2]:text-[21px] [&_h2]:font-semibold ' +
  '[&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-[17px] [&_h3]:font-semibold [&_hr]:my-4 [&_hr]:border-[var(--line)] [&_img]:max-w-full [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 ' +
  '[&_pre]:my-3 [&_pre]:overflow-auto [&_pre]:rounded-[10px] [&_pre]:bg-[var(--paper-3)] [&_pre]:p-3 [&_pre_code]:bg-transparent [&_table]:my-3 [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--line)] [&_td]:px-2 [&_td]:py-1 ' +
  '[&_th]:border [&_th]:border-[var(--line)] [&_th]:bg-[var(--paper-2)] [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-6 ' +
  '[&_input[type=checkbox]]:mr-2 [&_input[type=checkbox]]:align-middle [&_li:has(>input[type=checkbox])]:list-none [&_li:has(>input[type=checkbox])]:-ml-5 ' +
  '[&_.footnotes]:mt-6 [&_.footnotes]:text-[13px] [&_.footnotes]:text-[var(--ink-2)] [&_.footnotes_ol]:list-decimal [&_.fnref]:text-[0.75em]';

export function MarkdownViewer(props: ViewerProps) {
  const { source, mode } = props;
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const compact = mode === 'compact';

  useEffect(() => {
    const abort = new AbortController();
    fetchRange(source.url, 0, compact ? COMPACT_LIMIT : LIMIT, abort.signal)
      .then(({ bytes }) => renderMarkdown(new TextDecoder('utf-8').decode(bytes)))
      .then(setHtml, () => !abort.signal.aborted && setFailed(true));
    return () => abort.abort();
  }, [source.url, compact]);

  // Relative images come from the folder tree around the file: until they are found, they have no source (so the app's address is never requested).
  const [images, setImages] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (compact || html === null) return;
    const wanted = new Map(relativeImageSources(html).flatMap((src) => { const path = relativePathOf(src); return path ? [[src, path] as [string, RelativePath]] : []; }));
    if (wanted.size === 0) return;
    let live = true;
    relativeUrls(props.item, wanted).then(
      (urls) => live && setImages(urls),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [html, compact, props.item]);

  const body = useMemo(() => ({ __html: html === null ? '' : rewriteImages(html, images) }), [html, images]);

  // `#fn-…` links would change the app's address: scroll to the note instead.
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest('a');
    const hash = link?.getAttribute('href') ?? '';
    if (!hash.startsWith('#fn')) return;
    event.preventDefault();
    event.currentTarget.querySelector(`[id="${CSS.escape(hash.slice(1))}"]`)?.scrollIntoView({ block: 'center' });
  };

  if (failed) return <ViewerMessage source={source}>This file can’t be read here.</ViewerMessage>;
  if (compact) {
    return html === null ? (
      <ViewerLoading />
    ) : (
      <div className="max-h-[220px] overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-3" data-testid="viewer-markdown">
        {/* Sanitized by DOMPurify in renderMarkdown. */}
        <div className={BODY} dangerouslySetInnerHTML={body} />
      </div>
    );
  }
  return (
    <div className="flex h-full w-full flex-col rounded-[6px] bg-[var(--paper)]" data-testid="viewer-markdown">
      <div className="flex h-11 flex-none items-center justify-end border-b border-[var(--line)] px-3">
        <button
          type="button"
          onClick={() => setShowSource((on) => !on)}
          aria-pressed={showSource}
          className="inline-flex h-8 items-center gap-2 rounded-full border border-[var(--line-2)] px-3 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        >
          {showSource ? <Eye className="h-4 w-4" aria-hidden="true" /> : <Code className="h-4 w-4" aria-hidden="true" />}
          {showSource ? 'Rendered' : 'Source'}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {showSource ? (
          <Suspense fallback={<ViewerLoading />}>
            <TextViewer {...props} />
          </Suspense>
        ) : html === null ? (
          <ViewerLoading />
        ) : (
          <div className="mx-auto max-w-[760px] px-6 py-4">
            {/* Sanitized by DOMPurify in renderMarkdown. */}
            <div className={BODY} dangerouslySetInnerHTML={body} onClick={onClick} />
          </div>
        )}
      </div>
    </div>
  );
}
