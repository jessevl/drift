/**
 * @file PublicChildren.tsx
 * @description The listing of a shared folder for the public page, as a grid of tiles or a table: folders first, then files by name, paged ("Show more"), with thumbnails for images. A folder opens in place; a file opens the public Quick Look. Space previews the focused row.
 * Used by: the share page.
 *
 * This is the public counterpart of the app's `ChildrenView`: the app's one is wired to the sync stores, selection and
 * menus, none of which a visitor has, so the public page keeps the same look (tiles, rows, glyphs, metadata) in a
 * read-only component of its own.
 */
import { useEffect, useState, type KeyboardEvent } from 'react';
import { LayoutGrid, Rows3 } from '@/items/icons/lucide';
import { PlainItemGlyph } from '@/items/PlainItemGlyph';
import { isContainerType } from '@/items/registry';
import { ItemName } from '@/items/ui/ItemName';
import { countLabel, formatBytes, relativeTime } from '@/lib/format';
import { fetchChildren, urls, type PublicItem } from './publicApi';

export type ListMode = 'grid' | 'table';

interface Props {
  token: string;
  folderId: string;
  mode: ListMode;
  /** A folder to open in place. */
  onOpenFolder: (item: PublicItem) => void;
  /** A file (or native item) to preview; `siblings` are the loaded rows, for stepping with the arrows. */
  onPreview: (item: PublicItem, siblings: PublicItem[]) => void;
  /** An item to leave out (a page folder lists its subpages, not its first page). */
  hide?: string;
}

interface Loaded {
  status: 'loading' | 'ready' | 'failed';
  items: PublicItem[];
  /** The cursor of the next page, or '' at the end. */
  next: string;
}

/** Loads a folder's children a page at a time. The component is keyed by the folder, so a folder change starts from scratch. */
function useChildren(token: string, folderId: string) {
  const [state, setState] = useState<Loaded>({ status: 'loading', items: [], next: '' });
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let live = true;
    fetchChildren(token, folderId, '').then(
      (page) => live && setState({ status: 'ready', items: page.items, next: page.next }),
      () => live && setState({ status: 'failed', items: [], next: '' }),
    );
    return () => {
      live = false;
    };
  }, [token, folderId]);

  const more = async () => {
    if (state.next === '') return;
    setLoadingMore(true);
    try {
      const page = await fetchChildren(token, folderId, state.next);
      setState((current) => ({ status: 'ready', items: [...current.items, ...page.items], next: page.next }));
    } catch {
      setState((current) => ({ ...current, next: '' }));
    } finally {
      setLoadingMore(false);
    }
  };
  return { state, loadingMore, more };
}

function metaOf(item: PublicItem): string {
  if (isContainerType(item.type) && item.index === '') {
    const count = item.nativeCount + item.lazyCount;
    return count > 0 ? countLabel(count) : 'Empty';
  }
  return item.size > 0 ? formatBytes(item.size) : '';
}

function Thumb({ token, item }: { token: string; item: PublicItem }) {
  const [failed, setFailed] = useState(false);
  if (item.thumbs?.s && !failed) {
    return <img src={urls.content(token, item.id, 's')} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />;
  }
  return <PlainItemGlyph item={item} size="lg" />;
}

/** The listing of one folder; it starts over when the folder changes. */
export function PublicChildren(props: Props) {
  return <FolderListing key={props.folderId} {...props} />;
}

function FolderListing({ token, folderId, mode, onOpenFolder, onPreview, hide }: Props) {
  const { state, loadingMore, more } = useChildren(token, folderId);
  const items = state.items.filter((item) => item.id !== hide);

  const open = (item: PublicItem) => {
    if (isContainerType(item.type) && item.index === '') onOpenFolder(item);
    else onPreview(item, items);
  };
  const onKey = (event: KeyboardEvent, item: PublicItem) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      open(item);
    }
  };

  if (state.status === 'loading') {
    return (
      <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
        Loading…
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <p role="alert" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
        Could not load this folder.
      </p>
    );
  }
  if (items.length === 0) {
    return (
      <p data-testid="public-empty" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
        This folder is empty.
      </p>
    );
  }

  return (
    <div>
      {mode === 'grid' ? (
        <ul data-testid="public-grid" aria-label="Items" className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                data-testid="public-tile"
                data-name={item.name}
                onClick={() => open(item)}
                onKeyDown={(event) => onKey(event, item)}
                className="flex w-full flex-col overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] text-left hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
              >
                <span className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-[var(--paper-2)]">
                  <Thumb token={token} item={item} />
                </span>
                <span className="min-w-0 px-3 py-2">
                  <ItemName name={item.name} type={item.type} className="block text-sm font-medium text-[var(--ink)]" context="drive" />
                  <span className="block truncate text-xs text-[var(--ink-2)]">{metaOf(item)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul data-testid="public-table" aria-label="Items" className="overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
          {items.map((item) => (
            <li key={item.id} className="border-b border-[var(--line)] last:border-b-0">
              <button
                type="button"
                data-testid="public-row"
                data-name={item.name}
                onClick={() => open(item)}
                onKeyDown={(event) => onKey(event, item)}
                className="flex min-h-[46px] w-full items-center gap-3 px-3 text-left hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-inset focus-visible:outline-none"
              >
                <PlainItemGlyph item={item} />
                <ItemName name={item.name} type={item.type} className="min-w-0 flex-1 text-sm font-medium text-[var(--ink)]" context="drive" />
                <span className="w-[90px] text-right text-[12.5px] text-[var(--ink-2)] max-sm:hidden">{metaOf(item)}</span>
                <span className="w-[110px] text-right text-[12.5px] text-[var(--ink-2)] max-sm:hidden">{relativeTime(item.updated)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.next !== '' ? (
        <div className="mt-4 flex justify-center">
          <button type="button" disabled={loadingMore} onClick={() => void more()} className="h-9 rounded-full border border-[var(--line-2)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Show more
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The grid and table switch of the toolbar. */
export function ModeSwitch({ mode, onChange }: { mode: ListMode; onChange: (mode: ListMode) => void }) {
  const choices: { id: ListMode; label: string; Icon: typeof LayoutGrid }[] = [
    { id: 'grid', label: 'Grid', Icon: LayoutGrid },
    { id: 'table', label: 'Table', Icon: Rows3 },
  ];
  return (
    <div role="group" aria-label="View" className="flex gap-0.5 rounded-full border border-[var(--line-2)] bg-[var(--paper)] p-[3px]">
      {choices.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          aria-label={label}
          aria-pressed={mode === id}
          title={label}
          onClick={() => onChange(id)}
          className={`flex h-8 w-8 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${
            mode === id ? 'bg-[var(--active)] text-[var(--ink)] shadow-[var(--shadow-pill)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)]'
          }`}
        >
          <Icon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
