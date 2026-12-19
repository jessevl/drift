/**
 * @file JumpBackIn.tsx
 * @description Home's "Jump back in": up to five tiles for the items worth returning to, each with a picture suited to its type (a photo's thumbnail, a page's opening lines, a task list's progress, a glyph for the rest) and the reason it is there ("You edited · 09:42", "Mila added · Monday"). The heading links to Recent.
 * Based on docs/design/README.md and docs/api/home.md (the suggestions)
 *
 * Used by: the Home screen.
 */
import { Suspense, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from '@/items/icons/lucide';
import type { Suggestion } from '@/api/homeApi';
import { AppLink } from '@frameer/shell/AppLink';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { asListed } from '@/items/pageFolders';
import { getTypeDef, isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { ItemName } from '@/items/ui/ItemName';
import { suggestionLine } from './homeText';
import { ItemMenuZone } from '@/items/ui/ItemMenuZone';
import { ExcerptPicture, FolderMosaic } from './TilePictures';
import { tileColumns, tilesToShow } from './tileLayout';

/** The picture area of a tile, by what the type offers: a thumbnail (a PDF's first page, a board), its own tile component (a task ring), a folder's photo mosaic, a page's opening lines, or the glyph. */
function TilePicture({ item }: { item: Item }) {
  const url = useThumbUrl(item);
  const [broken, setBroken] = useState(false);
  const Tile = getTypeDef(item.type).Tile;
  if (url && !broken) return <img src={url} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} className="h-full w-full object-cover" />;
  if (Tile) {
    return (
      <Suspense fallback={null}>
        <Tile itemId={item.id} />
      </Suspense>
    );
  }
  if (isContainerType(item.type)) return <FolderMosaic folder={item} />;
  if (item.excerpt?.trim()) return <ExcerptPicture item={item} />;
  return (
    <div className="flex h-full w-full items-center justify-center">
      <ItemGlyph item={item} size="lg" />
    </div>
  );
}

function SuggestionTile({ suggestion }: { suggestion: Suggestion }) {
  const item = asListed(suggestion.item);
  return (
    <ItemMenuZone item={item} className="flex min-w-0 flex-col">
    <AppLink
      href={hrefOf(item)}
      data-testid="suggestion"
      className="group flex min-w-0 flex-col rounded-[var(--radius-list)] border border-transparent p-1.5 text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      <div className="h-32 overflow-hidden rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper-2)]">
        <TilePicture item={item} />
      </div>
      <span className="mt-2 flex min-w-0 items-center gap-2 px-1 text-sm font-medium">
        <ItemGlyph item={item} size="sm" />
        <ItemName name={item.name} type={item.type} className="min-w-0" />
      </span>
      <span className="truncate px-1 pt-0.5 text-[12.5px] text-[var(--ink-2)]">{suggestionLine(suggestion)}</span>
    </AppLink>
    </ItemMenuZone>
  );
}

const COLLAPSED_KEY = 'drift-home-jump-collapsed';

/** Whether the section was folded away on this browser; storage can be blocked, so a failure means open. */
function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Blocked storage only means the choice is not remembered.
  }
}

export function JumpBackIn({ suggestions }: { suggestions: Suggestion[] | null }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = () => {
    writeCollapsed(!collapsed);
    setCollapsed(!collapsed);
  };
  return (
    <section aria-labelledby="jump-back-in">
      <div className="mb-2.5 flex items-center gap-1.5">
        <h2 id="jump-back-in" className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls="jump-back-in-body"
            onClick={toggle}
            className="flex items-center gap-1.5 rounded uppercase tracking-[0.08em] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            <ChevronDown className={`h-4 w-4 text-[var(--ink-3)] transition-transform ${collapsed ? '-rotate-90' : ''}`} strokeWidth={1.7} aria-hidden="true" />
            Jump back in
          </button>
        </h2>
        <span className="flex-1" />
        <AppLink href="/drive/recent" className="flex items-center gap-1 rounded text-[13px] text-[var(--ink-2)] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          All recent
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
        </AppLink>
      </div>
      <div id="jump-back-in-body" hidden={collapsed}>
      {suggestions === null ? (
        <p role="status" aria-busy="true" className="py-6 text-sm text-[var(--ink-2)]">
          Loading…
        </p>
      ) : suggestions.length === 0 ? (
        <EmptyState kind="recent" size="compact" testId="suggestions-empty" title="Nothing to jump back to">
          Open or create something and it shows up here.
        </EmptyState>
      ) : (
        <TileGrid suggestions={suggestions} />
      )}
      </div>
    </section>
  );
}

/** The tiles in as many columns as the grid's own width holds, whole rows only. */
function TileGrid({ suggestions }: { suggestions: Suggestion[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(4);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    setColumns(tileColumns(node.clientWidth));
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setColumns(tileColumns(node.clientWidth)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="grid gap-x-3.5 gap-y-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {suggestions.slice(0, tilesToShow(suggestions.length, columns)).map((suggestion) => (
        <SuggestionTile key={suggestion.item.id} suggestion={suggestion} />
      ))}
    </div>
  );
}
