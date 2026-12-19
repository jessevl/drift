/**
 * @file PageBody.tsx
 * @description Read-only rendering of a shared page from the server's flat block list: headings, text with formatting and links, lists, to-dos, quotes, code, dividers, images, files, bookmarks, and embedded items as cards. No editor is loaded.
 * Used by: the share page.
 *
 * The server sends text runs, never HTML, and drops links that are not http, https or mailto. An embedded item inside the
 * share is a card that opens it; one outside the share is an anonymous card that names nothing.
 */
import { Fragment, type ReactNode } from 'react';
import { ExternalLink, FileText, Lock } from '@/items/icons/lucide';
import { PlainItemGlyph } from '@/items/PlainItemGlyph';
import { baseName } from '@/items/registry';
import { formatBytes } from '@/lib/format';
import type { PageBlock, Run } from './publicApi';

interface Props {
  blocks: PageBlock[];
  /** Opens an item inside the share. */
  onOpen: (id: string) => void;
}

const LINK = 'text-[var(--coral-ink)] underline underline-offset-2 hover:opacity-80 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

function RunView({ run, onOpen }: { run: Run; onOpen: (id: string) => void }) {
  let node: ReactNode = run.text;
  if (run.code) node = <code className="rounded bg-[var(--paper-3)] px-1 font-mono text-[0.9em]">{node}</code>;
  if (run.bold) node = <strong>{node}</strong>;
  if (run.italic) node = <em>{node}</em>;
  if (run.underline) node = <u>{node}</u>;
  if (run.strike) node = <s>{node}</s>;
  if (run.href) {
    return (
      <a href={run.href} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
        {node}
      </a>
    );
  }
  if (run.item) {
    const id = run.item;
    return (
      <button type="button" onClick={() => onOpen(id)} className={LINK}>
        {node}
      </button>
    );
  }
  return <>{node}</>;
}

function Runs({ runs, onOpen }: { runs: Run[] | undefined; onOpen: (id: string) => void }) {
  if (!runs || runs.length === 0) return <br />;
  return (
    <>
      {runs.map((run, index) => (
        <RunView key={index} run={run} onOpen={onOpen} />
      ))}
    </>
  );
}

function EmbedCard({ block, onOpen }: { block: PageBlock; onOpen: (id: string) => void }) {
  const embed = block.embed;
  if (!embed?.inShare || !embed.id || !embed.type) {
    return (
      <div data-testid="page-embed-outside" className="my-3 flex items-center gap-3 rounded-2xl border border-dashed border-[var(--line-2)] p-3 text-sm text-[var(--ink-2)]">
        <Lock className="h-4 w-4" aria-hidden="true" />
        An item that is not part of this share
      </div>
    );
  }
  const id = embed.id;
  return (
    <button
      type="button"
      data-testid="page-embed"
      onClick={() => onOpen(id)}
      className="my-3 flex w-full items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3 text-left hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
    >
      <PlainItemGlyph item={{ type: embed.type, name: embed.name ?? '', mime: embed.mime ?? '' }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[var(--ink)]">{baseName({ name: embed.name ?? '', type: embed.type })}</span>
        {embed.size ? <span className="block text-xs text-[var(--ink-2)]">{formatBytes(embed.size)}</span> : null}
      </span>
    </button>
  );
}

function BlockView({ block, ordinal, onOpen }: { block: PageBlock; ordinal: number; onOpen: (id: string) => void }) {
  const indent = { paddingLeft: `${(block.depth ?? 0) * 24}px` };
  const text = <Runs runs={block.runs} onOpen={onOpen} />;
  switch (block.type) {
    case 'heading1':
      return <h2 className="mb-2 mt-6 text-[28px] font-bold leading-tight text-[var(--ink)]">{text}</h2>;
    case 'heading2':
      return <h3 className="mb-2 mt-5 text-[22px] font-semibold leading-snug text-[var(--ink)]">{text}</h3>;
    case 'heading3':
      return <h4 className="mb-1.5 mt-4 text-[18px] font-semibold text-[var(--ink)]">{text}</h4>;
    case 'bulleted':
      return (
        <div style={indent} className="flex gap-2 py-0.5">
          <span aria-hidden="true">•</span>
          <p className="min-w-0 flex-1">{text}</p>
        </div>
      );
    case 'numbered':
      return (
        <div style={indent} className="flex gap-2 py-0.5">
          <span aria-hidden="true" className="tabular-nums">{ordinal}.</span>
          <p className="min-w-0 flex-1">{text}</p>
        </div>
      );
    case 'todo':
      return (
        <div style={indent} className="flex items-start gap-2 py-0.5">
          <input type="checkbox" checked={block.checked === true} readOnly disabled aria-label={block.checked ? 'Done' : 'Not done'} className="mt-1.5 h-4 w-4 accent-[var(--coral-strong)]" />
          <p className={`min-w-0 flex-1 ${block.checked ? 'text-[var(--ink-2)] line-through' : ''}`}>{text}</p>
        </div>
      );
    case 'quote':
      return <blockquote className="my-2 border-l-2 border-[var(--line-2)] pl-3 text-[var(--ink-2)]">{text}</blockquote>;
    case 'code':
      return <pre className="my-3 overflow-auto rounded-[10px] bg-[var(--paper-3)] p-3 font-mono text-[13px]">{text}</pre>;
    case 'divider':
      return <hr className="my-4 border-[var(--line)]" />;
    case 'image':
      return block.src ? <img src={block.src} alt={block.alt ?? ''} loading="lazy" className="my-3 max-w-full rounded-[10px]" /> : null;
    case 'file':
      return block.src ? (
        <a href={block.src} target="_blank" rel="noopener noreferrer" className="my-3 flex items-center gap-3 rounded-2xl border border-[var(--line)] p-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <FileText className="h-4 w-4" aria-hidden="true" />
          {block.name || 'File'}
        </a>
      ) : null;
    case 'bookmark':
      return block.url ? (
        <a href={block.url} target="_blank" rel="noopener noreferrer nofollow" className="my-3 flex items-center gap-3 rounded-2xl border border-[var(--line)] p-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          <span className="min-w-0 truncate">{block.name || block.url}</span>
        </a>
      ) : null;
    case 'embed':
      return <EmbedCard block={block} onOpen={onOpen} />;
    default:
      return <p className="py-0.5">{text}</p>;
  }
}

/** The position of a numbered block in its run of numbered blocks at the same depth. */
function ordinalOf(blocks: PageBlock[], index: number): number {
  const here = blocks[index];
  let n = 1;
  for (let i = index - 1; i >= 0; i--) {
    const before = blocks[i];
    if (!before || before.type !== 'numbered' || (before.depth ?? 0) < (here?.depth ?? 0)) break;
    if ((before.depth ?? 0) === (here?.depth ?? 0)) n++;
  }
  return n;
}

export function PageBody({ blocks, onOpen }: Props) {
  return (
    <article data-testid="public-page-body" className="mx-auto w-full max-w-[760px] text-[15.5px] leading-[1.7] text-[var(--ink)] break-words">
      {blocks.length === 0 ? <p className="text-[var(--ink-2)]">This page is empty.</p> : null}
      {blocks.map((block, index) => (
        <Fragment key={index}>
          <BlockView block={block} ordinal={ordinalOf(blocks, index)} onOpen={onOpen} />
        </Fragment>
      ))}
    </article>
  );
}
