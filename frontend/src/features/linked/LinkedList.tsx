/**
 * @file LinkedList.tsx
 * @description The rows and tiles of a linked folder's directory: the glyph (or a thumbnail the server made), name, size and date, and for each entry Copy into Drive and, on files, Download. The same row and tile shapes as the Drive listing; there is no selection, drag or rename because nothing here can change.
 * Used by: the linked-folder view.
 */
import { memo, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { LinkedEntry } from '@/api/linkedApi';
import { linkedFileUrl, linkedThumbUrl } from '@/api/linkedApi';
import { Copy, Download } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import { hasThumbnail } from './hasThumbnail';
import { tileLayout, pictureHeight, TILE_GAP, ROW_HEIGHT } from '@/items/children/layout';
import { useElementWidth } from '@/items/children/useElementWidth';
import { useVirtualRows, type ScrollApi } from '@/items/children/useVirtualRows';
import { formatBytes, relativeTime } from '@/lib/format';

const ICON_BUTTON = 'flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

interface ListProps {
  workspace: string;
  name: string;
  token: string | null;
  entries: readonly LinkedEntry[];
  onOpen: (entry: LinkedEntry) => void;
  onCopy: (entry: LinkedEntry) => void;
  /** The scrolling element the rows are windowed in. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Asked for when the last rows come into view (the next page of the directory). */
  onNearEnd?: () => void;
  /** Search results show where each entry lives. */
  showPath?: boolean;
}

const subject = (entry: LinkedEntry) => ({ type: entry.type === 'folder' ? ('folder' as const) : ('file' as const), name: entry.name, mime: entry.mime });

const parentOf = (path: string): string => {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
};

/** The distance from the top of the scroll area to the list, kept current as what sits above it (header, Up button) changes height. */
function useOffsetTop(ref: RefObject<HTMLElement | null>, scrollRef: RefObject<HTMLElement | null>): number {
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const top = ref.current?.offsetTop ?? 0;
    if (top !== offset) setOffset(top);
  }, [ref, offset]);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return undefined;
    const observer = new ResizeObserver(() => setOffset(ref.current?.offsetTop ?? 0));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [ref, scrollRef]);
  return offset;
}

function Actions({ workspace, name, token, entry, onCopy }: Pick<ListProps, 'workspace' | 'name' | 'token' | 'onCopy'> & { entry: LinkedEntry }) {
  return (
    <span className="flex items-center gap-0.5">
      {entry.type === 'file' && token ? (
        <a href={linkedFileUrl(workspace, name, entry.path, token, true)} download={entry.name} aria-label={`Download ${entry.name}`} title="Download" className={ICON_BUTTON}>
          <Download className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </a>
      ) : null}
      <button type="button" aria-label={`Copy ${entry.name} into Drive`} title="Copy into Drive" onClick={() => onCopy(entry)} className={ICON_BUTTON}>
        <Copy className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
      </button>
    </span>
  );
}

export const LinkedRows = memo(function LinkedRows({ entries, showPath, onOpen, scrollRef, onNearEnd, ...rest }: ListProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const api = useRef<ScrollApi | null>(null);
  const scrollMargin = useOffsetTop(listRef, scrollRef);
  const { rows, total } = useVirtualRows({ count: entries.length, size: ROW_HEIGHT.list, scrollRef, columns: 1, api, onNearEnd, scrollMargin });
  return (
    <ul ref={listRef} aria-label="Items" data-testid="linked-rows" style={{ height: total }} className="relative overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
      {rows.map((row) => {
        const entry = entries[row.index];
        if (!entry) return null;
        return (
          <li
            key={entry.path}
            data-testid="linked-row"
            style={{ height: ROW_HEIGHT.list, transform: `translateY(${row.start}px)` }}
            className="absolute left-0 top-0 flex w-full items-center gap-3 border-b border-[var(--line)] px-3 hover:bg-[var(--hover)]"
          >
            <button type="button" onClick={() => onOpen(entry)} className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
              <ItemGlyph item={subject(entry)} />
              <span className="min-w-0 flex-1">
                <ItemName name={entry.name} type={entry.type === 'folder' ? 'folder' : 'file'} className="block text-sm font-medium text-[var(--ink)]" />
                {showPath && parentOf(entry.path) ? <span className="block truncate text-[12px] text-[var(--ink-2)]">{parentOf(entry.path)}</span> : null}
              </span>
            </button>
            <span className="hidden w-20 flex-shrink-0 text-right text-[12.5px] tabular-nums text-[var(--ink-2)] sm:block">{entry.type === 'file' ? formatBytes(entry.size) : ''}</span>
            <span className="hidden w-28 flex-shrink-0 text-right text-[12.5px] text-[var(--ink-2)] md:block">{entry.modified ? relativeTime(entry.modified) : ''}</span>
            <Actions {...rest} entry={entry} />
          </li>
        );
      })}
    </ul>
  );
});

function Tile({ entry, width, picture, workspace, name, token, onOpen, onCopy }: Omit<ListProps, 'entries' | 'showPath' | 'scrollRef' | 'onNearEnd'> & { entry: LinkedEntry; width: number; picture: number }) {
  const [broken, setBroken] = useState(false);
  const thumb = token && entry.type === 'file' && hasThumbnail(entry.mime) && !broken ? linkedThumbUrl(workspace, name, entry.path, token, 'm') : null;
  return (
    <li data-testid="linked-tile" style={{ width }} className="group relative flex-shrink-0">
      <button type="button" onClick={() => onOpen(entry)} aria-label={`Open ${entry.name}`} style={{ height: picture }} className="flex w-full items-center justify-center overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
        {thumb ? <img src={thumb} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} className="h-full w-full object-cover" /> : <ItemGlyph item={subject(entry)} size="lg" />}
      </button>
      <span className="mt-1 block truncate px-0.5 text-[12.5px] font-medium text-[var(--ink)]">{entry.name}</span>
      <span className="absolute right-1.5 top-1.5 rounded-full bg-[var(--paper)] opacity-0 shadow-sm focus-within:opacity-100 group-hover:opacity-100">
        <Actions workspace={workspace} name={name} token={token} entry={entry} onCopy={onCopy} />
      </span>
    </li>
  );
}

export const LinkedTiles = memo(function LinkedTiles({ entries, scrollRef, onNearEnd, ...rest }: ListProps) {
  const wrapperRef = useRef<HTMLUListElement>(null);
  const api = useRef<ScrollApi | null>(null);
  const width = useElementWidth(wrapperRef, 960);
  const layout = tileLayout(width);
  const picture = pictureHeight(layout.tileWidth);
  const scrollMargin = useOffsetTop(wrapperRef, scrollRef);
  const { rows, total } = useVirtualRows({ count: Math.ceil(entries.length / layout.columns), size: layout.lineHeight, scrollRef, columns: layout.columns, api, onNearEnd, scrollMargin });
  return (
    <ul ref={wrapperRef} aria-label="Items" data-testid="linked-tiles" style={{ height: total }} className="relative">
      {rows.map((row) => (
        <li key={row.index} role="presentation" style={{ height: layout.lineHeight - TILE_GAP, transform: `translateY(${row.start}px)`, gap: TILE_GAP }} className="absolute left-0 top-0 flex w-full">
          <ul role="presentation" className="contents">
            {entries.slice(row.index * layout.columns, (row.index + 1) * layout.columns).map((entry) => (
              <Tile key={entry.path} entry={entry} width={layout.tileWidth} picture={picture} {...rest} />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
});
