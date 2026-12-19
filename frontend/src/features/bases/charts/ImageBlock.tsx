/**
 * @file ImageBlock.tsx
 * @description The image block of a dashboard: a picture from a file in the drive (picked with the item picker), shown with its thumbnail and a description for screen readers. A picture the server has no thumbnail for shows the file's glyph and name instead.
 * Used by: the dashboard view.
 */
import { lazy, Suspense, useState } from 'react';
import { ImageIcon } from '@/items/icons/lucide';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { ItemGlyph } from '@/items/ItemGlyph';
import { Thumb } from '@/items/children/Thumb';
import { hasThumb } from '@/items/children/thumbSizes';
import { useItemsStore } from '@/stores/itemsStore';
import type { DashboardBlock } from './dashboardBlocks';

const ItemPicker = lazy(() => import('@/items/ItemPicker').then((m) => ({ default: m.ItemPicker })));

interface Props {
  block: DashboardBlock;
  height: number;
  editable: boolean;
  onChange: (patch: Partial<DashboardBlock>) => void;
}

export function ImageBlock({ block, height, editable, onChange }: Props) {
  const item = useItemsStore((s) => (block.itemId ? s.byId[block.itemId] : undefined));
  const [picking, setPicking] = useState(false);
  const picker = picking ? (
    <Suspense fallback={null}>
      <ItemPicker
        title="Choose a picture"
        types={['file']}
        creatable={false}
        onClose={() => setPicking(false)}
        onPick={(picked) => {
          setPicking(false);
          onChange({ itemId: picked.id, alt: block.alt || picked.name });
        }}
      />
    </Suspense>
  ) : null;

  if (!block.itemId) {
    return (
      <>
        <EmptyState kind="search" testId="image-empty">
          {editable ? (
            <button type="button" data-testid="image-pick" onClick={() => setPicking(true)} className="rounded-md px-2 py-1 text-[var(--coral-ink)] hover:bg-[var(--coral-soft)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
              Choose a picture
            </button>
          ) : (
            'No picture chosen.'
          )}
        </EmptyState>
        {picker}
      </>
    );
  }
  const label = block.alt || item?.name || 'Picture';
  return (
    <div className="flex flex-col gap-1.5" data-testid="image-block">
      <div role="img" aria-label={label} className="relative flex w-full items-center justify-center overflow-hidden rounded-md bg-[var(--paper-2)]" style={{ height }}>
        {item && hasThumb(item) ? (
          <Thumb item={item} size="m" />
        ) : item ? (
          <span className="flex flex-col items-center gap-1 text-xs text-[var(--ink-2)]">
            <ItemGlyph item={item} size="lg" />
            {item.name}
          </span>
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs text-[var(--ink-2)]">
            <ImageIcon className="h-6 w-6" aria-hidden="true" />
            This picture is not available.
          </span>
        )}
      </div>
      {editable ? (
        <div className="flex items-center gap-2">
          <input aria-label="Picture description" value={block.alt ?? ''} placeholder="Describe the picture" onChange={(e) => onChange({ alt: e.target.value })} className="h-8 min-w-0 flex-1 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none" />
          <button type="button" onClick={() => setPicking(true)} className="h-8 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Change
          </button>
        </div>
      ) : null}
      {picker}
    </div>
  );
}
