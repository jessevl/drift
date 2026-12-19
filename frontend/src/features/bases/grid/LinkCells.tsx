/**
 * @file LinkCells.tsx
 * @description The cells of `page` and `item` fields: a link shows the item's glyph and name (a missing one reads "Deleted page" or "Deleted item"), and the cell menu links an existing page, creates a page for the row ("Create page": a new `.dpage` named after the row, with a link back to the base), opens the page, or clears the link.
 * Used by: the grid cell, the expand panel and the cell editor.
 *
 * The page is an independent item: renaming, moving or deleting it never changes the row. The cell keeps the id, and a
 * deleted page shows "Deleted page" until it is relinked.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { toastError } from '@frameer/components';
import { createRowPage } from '@/api/baseTransferApi';
import { fetchItem } from '@/api/itemsApi';
import { AppLink } from '@frameer/shell/AppLink';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { baseName } from '@/items/registry';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import type { BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import { useItemsStore } from '@/stores/itemsStore';
import { flushBaseSettled } from '@/sync/bases/baseRows';
import { syncEngine } from '@/sync/engine';

/**
 * Waits until the row queue and the item queue (the base's document with the new field) have reached the server. A queue
 * run that is already going makes `processQueue` return at once, so one call is not enough: ask again until nothing waits
 * (about ten seconds at most).
 */
async function settleQueues(base: string, workspace: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    await flushBaseSettled(base);
    await syncEngine.processQueue(workspace);
    if ((await syncEngine.getState(workspace)).pendingCount === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

const ItemPicker = lazy(() => import('@/items/ItemPicker').then((m) => ({ default: m.ItemPicker })));

function idsOf(value: CellValue): string[] {
  if (typeof value === 'string') return value === '' ? [] : [value];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function LinkChip({ id, kind }: { id: string; kind: 'page' | 'item' }) {
  const item = useItemsStore((s) => s.byId[id]);
  if (!item || item.deleted) return <span className="truncate italic text-[var(--ink-2)]">{kind === 'page' ? 'Deleted page' : 'Deleted item'}</span>;
  return (
    <AppLink href={hrefOf(item)} onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} className="flex min-w-0 items-center gap-1.5 rounded text-[var(--ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none" data-testid="page-link">
      <ItemGlyph item={item} size="sm" />
      <span className="truncate">{baseName(item)}</span>
    </AppLink>
  );
}

/** A page or item cell at rest. */
export function LinkCellView({ field, value }: { field: FieldDef; value: CellValue }) {
  const kind = field.type === 'page' ? 'page' : 'item';
  const ids = idsOf(value);
  if (ids.length === 0) return null;
  return (
    <span className="flex min-w-0 gap-2 overflow-hidden">
      {ids.map((id) => (
        <LinkChip key={id} id={id} kind={kind} />
      ))}
    </span>
  );
}

interface EditorProps {
  field: FieldDef;
  value: CellValue;
  row: BaseRow;
  onCommit: (value: CellValue) => void;
  onCancel: () => void;
}

/** The menu of a page or item cell. */
export function LinkEditor({ field, value, row, onCommit, onCancel }: EditorProps) {
  const router = useRouter();
  const isPage = field.type === 'page';
  const ids = idsOf(value);
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const [picking, setPicking] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (holder.current) setAnchor(anchorOf(holder.current));
  }, []);
  const existing = ids[0] ? useItemsStore.getState().byId[ids[0]] : undefined;

  const create = () => {
    // The server makes the page: the row and the field must be there first (they may still be in the offline queue).
    settleQueues(row.base, row.workspace)
      .then(() => createRowPage(row.base, row.id, field.id))
      .then(async (page) => {
        // The server made the page, so this device has not heard of it yet: add it to the store so the cell can show its name.
        const item = await fetchItem(page.id).catch(() => null);
        if (item) useItemsStore.getState().applyChange({ action: 'create', record: item });
        onCommit(page.id);
      })
      .catch((error: unknown) => {
        toastError(error instanceof Error ? error.message : 'Could not make the page');
        onCancel();
      });
  };

  const entries: MenuEntry[] = [
    ...(isPage && existing && !existing.deleted ? [{ id: 'open', label: 'Open page', onSelect: () => { router.history.push(hrefOf(existing)); onCancel(); } } satisfies MenuEntry] : []),
    { id: 'link', label: isPage ? (ids.length > 0 ? 'Relink to another page…' : 'Link existing page…') : 'Add an item…', onSelect: () => setPicking(true), keepOpen: true },
    ...(isPage ? [{ id: 'create', label: 'Create page', onSelect: create } satisfies MenuEntry] : []),
    ...(ids.length > 0 ? [{ id: 'clear', label: isPage ? 'Remove the link' : 'Clear', onSelect: () => onCommit(null), divider: true, danger: true } satisfies MenuEntry] : []),
  ];

  return (
    <div ref={holder} className="h-full w-full" onKeyDown={(e) => e.stopPropagation()}>
      {anchor && !picking ? (
        <FloatingPanel anchor={anchor} onClose={onCancel} label={`${field.name} link`} role="menu" className="w-56">
          <MenuList entries={entries} onDone={() => undefined} />
        </FloatingPanel>
      ) : null}
      {picking ? (
        <Suspense fallback={null}>
          <ItemPicker
            title={isPage ? 'Link a page' : 'Link an item'}
            {...(isPage ? { types: ['page'] as const } : {})}
            creatable={false}
            onClose={onCancel}
            onPick={(item) => onCommit(isPage ? item.id : [...new Set([...ids, item.id])])}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
