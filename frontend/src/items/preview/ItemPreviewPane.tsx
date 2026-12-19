/**
 * @file ItemPreviewPane.tsx
 * @description The 220px pane beside the search palette's and the link picker's results: a thumbnail card (the file's thumbnail, a page's excerpt, otherwise its glyph), the name, where it lives and when and by whom it was last edited. It follows the highlighted row; a row that is only a partial search hit is completed by fetching the item.
 *
 * Shown from the `md` breakpoint up, since the pane needs room beside the list. Fetching waits briefly so arrowing through rows does not fire a request per row.
 * Used by: the command palette, ItemPicker.
 */
import { Thumb } from '@/items/children/Thumb';
import { hasThumb } from '@/items/children/thumbSizes';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { EditedBy } from '../ui/EditedBy';
import { useItemsStore } from '@/stores/itemsStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { pathLabel } from './pathLabel';
import { useFullItem } from './useFullItem';

function Editor({ item }: { item: Item }) {
  return (
    <>
      edited <EditedBy item={item} />
    </>
  );
}

type Fallback = Pick<Item, 'name' | 'type' | 'icon' | 'color' | 'path'>;

/** `fallback` is what the row itself knows, shown while the full item is on its way. */
export function ItemPreviewPane({ id, fallback }: { id: string | null; fallback?: Fallback }) {
  const item = useFullItem(id);
  const byId = useItemsStore((s) => s.byId);
  const visited = useVisitedFoldersStore((s) => s.byId);
  const shown: Fallback | undefined = item ?? fallback;
  const lookup = (folderId: string) => (byId[folderId] ?? visited[folderId])?.name;

  return (
    <aside aria-label="Preview" data-testid="item-preview-pane" className="hidden w-[220px] flex-none flex-col gap-3 border-l border-[var(--line)] bg-[var(--paper-2)] p-3.5 md:flex">
      {shown ? (
        <>
          <div className="relative flex h-[82px] items-center justify-center overflow-hidden rounded-[12px] border border-[var(--line)] bg-[var(--paper)]">
            {item && hasThumb(item) ? (
              <Thumb item={item} size="s" />
            ) : item?.excerpt ? (
              <p className="line-clamp-4 self-start px-2.5 py-2 text-[11px] leading-[1.4] text-[var(--ink-2)]">{item.excerpt}</p>
            ) : (
              <ItemGlyph item={shown} size="lg" />
            )}
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-semibold text-[var(--ink)]">
              <ItemName name={shown.name} type={shown.type} />
            </p>
            <p className="mt-0.5 truncate text-xs text-[var(--ink-2)]">{kindLabel(glyphKindOf({ type: shown.type, name: shown.name, mime: item?.mime ?? '' }))}</p>
            {item || shown.path !== '' ? (
              <p className="mt-0.5 text-xs text-[var(--ink-2)]" data-testid="item-preview-meta">
                {pathLabel(shown.path, lookup)}
                {item ? (
                  <>
                    {' · '}
                    <Editor item={item} />
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
    </aside>
  );
}
