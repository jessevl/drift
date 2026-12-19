/**
 * @file LinkTool.tsx
 * @description The link pill of a Word document, shown while the caret is in a link: the address (opens in a new tab), Copy link, Edit link and Remove link. The editor's own link bubble stays in the page, hidden (editorTheme.css): the pill reads the link from it and Remove presses its button, because the editor's async API has no link command; Edit opens the editor's link dialog (on Drift's tokens), which edits the link at the caret.
 * Used by: DocxPane.
 */
import { useEffect, useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { ObjectPill, PillRule } from './ObjectPill';
import { ToolButton } from './parts';
import { DOCX_DOM, type DocxStore } from '../boContract';

/** The address of the link the caret is in, read from the editor's (hidden) link bubble. */
function useCaretLink(): string | null {
  const [href, setHref] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setHref(document.querySelector<HTMLAnchorElement>(DOCX_DOM.linkBubbleHref)?.getAttribute('href') ?? null);
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return href;
}

export function DocxLinkPill({ store, refocus }: { store: DocxStore | null; refocus: () => void }) {
  const href = useCaretLink();
  if (!href) return null;
  const shown = href.replace(/^(https?:\/\/|mailto:)/, '').replace(/\/$/, '');
  return (
    <ObjectPill label="Link" refocus={refocus} testId="docx-link-pill">
      <a href={href} target="_blank" rel="noopener noreferrer" className="max-w-[260px] truncate rounded-full px-2.5 py-1.5 text-[13px] text-[var(--coral-ink)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        {shown}
      </a>
      <PillRule />
      <ToolButton
        pill
        icon="copylink"
        label="Copy link"
        onRun={() =>
          void navigator.clipboard.writeText(href).then(
            () => toastSuccess('Link copied'),
            () => toastError('The link could not be copied.'),
          )
        }
      />
      <ToolButton pill icon="rename" label="Edit link" onRun={() => void store?.execute('insertLink', null)} />
      <ToolButton pill icon="close" label="Remove link" onRun={() => document.querySelector<HTMLButtonElement>(DOCX_DOM.linkBubbleRemove)?.click()} />
    </ObjectPill>
  );
}
