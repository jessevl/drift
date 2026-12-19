/**
 * @file ArchiveViewer.tsx
 * @description The contents of a zip file as a tree with sizes. The server reads only the archive's central directory (Range requests on the stored blob), so even a multi-gigabyte zip lists at once; the first 10,000 entries are shown. Text and picture entries have a "Preview" button that shows them inside the viewer (served from the entry endpoint as a sandboxed attachment, at most 80 MB), and a password-protected archive says so.
 * Used by: the preview registry.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowLeft, ChevronRight, Eye, File, Folder, Lock } from '@/items/icons/lucide';
import { entryUrl, fetchArchive, type ArchiveListing } from '@/api/previewApi';
import { countLabel, formatBytes } from '@/lib/format';
import type { ViewerProps } from '../registry';
import { entryPreviewKind, treeRows } from './archiveTree';
import { ImageViewer } from './ImageViewer';
import { TextViewer } from './TextViewer';
import { OUTLINED_LINK } from './helpers';
import { ViewerLoading, ViewerMessage } from './shared';

const ROW = 32;

export function ArchiveViewer(props: ViewerProps) {
  const { item, source, mode } = props;
  const [listing, setListing] = useState<ArchiveListing | null>(null);
  const [failed, setFailed] = useState(false);
  // The folders at the top are open to begin with, so a first look shows something.
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const [inside, setInside] = useState<{ path: string; size: number } | null>(null);

  useEffect(() => {
    let live = true;
    fetchArchive(item.id).then(
      (value) => live && setListing(value),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [item.id, source.sha]);

  const entries = listing?.entries;
  const open = useMemo(() => expanded ?? new Set((entries ?? []).filter((e) => e.dir && !e.path.includes('/')).map((e) => e.path)), [expanded, entries]);
  const rows = useMemo(() => (entries ? treeRows(entries, open) : []), [entries, open]);

  if (failed) return <ViewerMessage source={source}>This archive can’t be listed here.</ViewerMessage>;
  if (!listing) return <ViewerLoading />;
  const files = listing.entries.filter((e) => !e.dir).length;
  const summary = `${countLabel(listing.total, 'entry', 'entries')}${listing.total > listing.entries.length ? `, first ${listing.entries.length} shown` : ''}`;

  const toggle = (path: string) => {
    const next = new Set(open);
    if (!next.delete(path)) next.add(path);
    setExpanded(next);
  };

  if (mode === 'compact') {
    return (
      <div className="overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] py-1 text-[13px]" data-testid="viewer-archive">
        <ul>
          {rows.slice(0, 7).map((row) => (
            <li key={row.path} className="flex items-center gap-2 px-3 py-1" style={{ paddingLeft: 12 + row.depth * 14 }}>
              {row.dir ? <Folder className="h-4 w-4 flex-none text-[var(--ink-3)]" aria-hidden="true" /> : <File className="h-4 w-4 flex-none text-[var(--ink-3)]" aria-hidden="true" />}
              <span className="truncate text-[var(--ink)]">{row.name}</span>
            </li>
          ))}
        </ul>
        <p className="px-3 pb-1 pt-1 text-[12px] text-[var(--ink-2)]">
          {listing.encrypted ? 'Password protected · ' : ''}
          {files > 0 ? `${countLabel(files, 'file')} · ` : ''}
          {summary}
        </p>
      </div>
    );
  }
  if (inside) return <EntryPreview {...props} entry={inside} onBack={() => setInside(null)} />;
  return <FullTree rows={rows} onToggle={toggle} open={open} summary={summary} encrypted={listing.encrypted} onPreview={(path, size) => setInside({ path, size })} />;
}

interface FullTreeProps {
  rows: ReturnType<typeof treeRows>;
  onToggle: (path: string) => void;
  open: ReadonlySet<string>;
  summary: string;
  encrypted: boolean;
  onPreview: (path: string, size: number) => void;
}

function FullTree({ rows, onToggle, open, summary, encrypted, onPreview }: FullTreeProps) {
  const scroller = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 12 });
  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-[6px] bg-[var(--paper)]" data-testid="viewer-archive">
      <div ref={scroller} role="tree" aria-label="Archive contents" className="min-h-0 flex-1 overflow-auto py-1 text-[13.5px]">
        <div className="relative" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((v) => {
            const row = rows[v.index];
            if (!row) return null;
            const isOpen = row.dir && open.has(row.path);
            return (
              <div
                key={row.path}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-expanded={row.dir ? isOpen : undefined}
                data-entry={row.path}
                onClick={row.dir ? () => onToggle(row.path) : undefined}
                className={`absolute left-0 flex w-full items-center gap-2 pr-4 hover:bg-[var(--hover)] ${row.dir ? 'cursor-pointer' : ''}`}
                style={{ top: v.start, height: ROW, paddingLeft: 14 + row.depth * 20 }}
              >
                {row.dir ? <ChevronRight className={`h-4 w-4 flex-none text-[var(--ink-3)] transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden="true" /> : <span className="w-4 flex-none" />}
                {row.dir ? <Folder className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" /> : <File className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{row.name}</span>
                {!row.dir && !encrypted && entryPreviewKind(row.path, row.size) ? (
                  <button
                    type="button"
                    aria-label={`Preview ${row.name}`}
                    onClick={() => onPreview(row.path, row.size)}
                    className="flex h-7 w-7 flex-none items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : null}
                <span className="flex-none text-[12.5px] tabular-nums text-[var(--ink-2)]">{formatBytes(row.size)}</span>
              </div>
            );
          })}
        </div>
      </div>
      <p className="flex flex-none items-center gap-2 border-t border-[var(--line)] bg-[var(--paper-2)] px-4 py-2 text-[13px] text-[var(--ink-2)]">
        {encrypted ? (
          <>
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span data-testid="archive-encrypted">This archive is password protected, so its files cannot be previewed.</span>
            <span aria-hidden="true">·</span>
          </>
        ) : null}
        {summary}
      </p>
    </div>
  );
}

/** One file of the archive shown in place of the tree, with a way back. */
function EntryPreview({ item, source, entry, onBack, zoom, onZoomChange }: ViewerProps & { entry: { path: string; size: number }; onBack: () => void }) {
  const kind = entryPreviewKind(entry.path, entry.size);
  const url = entryUrl(item.id, entry.path, source.token);
  // The viewers read the item's name for the language and the source's URL and size for the bytes.
  const entryItem = { ...item, name: entry.path.slice(entry.path.lastIndexOf('/') + 1), size: entry.size };
  const entrySource = { ...source, url, downloadUrl: url, name: entryItem.name, size: entry.size, mime: kind === 'image' ? 'image/*' : 'text/plain', variantUrl: () => null };
  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-[6px] bg-[var(--paper)]" data-testid="archive-entry">
      <div className="flex h-12 flex-none items-center gap-3 border-b border-[var(--line)] px-3">
        <button type="button" onClick={onBack} className={OUTLINED_LINK}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to the list
        </button>
        <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--ink)]">{entry.path}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {kind === 'image' ? (
          <ImageViewer item={entryItem} source={entrySource} mode="full" zoom={zoom} onZoomChange={onZoomChange} />
        ) : (
          <TextViewer item={entryItem} source={entrySource} mode="full" zoom={zoom} onZoomChange={onZoomChange} />
        )}
      </div>
    </div>
  );
}
