/**
 * @file ItemCard.tsx
 * @description The preview of anything without a viewer: the glyph, the name, the kind and size, and Download (files) or Open (folders and other types). Quick Look shows it for formats nothing renders (video the browser cannot play aside, those say so themselves), for folders, and for whiteboards until their preview exists.
 * Used by: FileViewer, QuickLook.
 */
import { useRouter } from '@tanstack/react-router';
import { Download } from '@/items/icons/lucide';
import { downloadItems } from '@/items/actions/operations';
import { hrefOf } from '@/items/hrefs';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { ItemGlyph } from '@/items/ItemGlyph';
import { hasBlob, isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { countLabel, formatBytes } from '@/lib/format';
import { OUTLINED_LINK } from './viewers/helpers';

export function ItemCard({ item, large = false }: { item: Item; large?: boolean }) {
  const router = useRouter();
  const container = isContainerType(item.type);
  const size = container ? (item.nativeCount + item.lazyCount > 0 ? countLabel(item.nativeCount + item.lazyCount) : null) : item.size > 0 ? formatBytes(item.size) : null;
  return (
    <div
      data-testid="item-card"
      className={`flex w-full flex-col items-center justify-center gap-3 border border-[var(--line)] text-center ${large ? 'mx-auto max-w-[420px] rounded-[18px] bg-[var(--paper)] px-8 py-10' : 'rounded-[13px] bg-[var(--paper-2)] p-5'}`}
    >
      <ItemGlyph item={item} size="lg" />
      <div className="min-w-0 max-w-full">
        <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
          <ItemName name={item.name} type={item.type} />
        </p>
        <p className="text-[13px] text-[var(--ink-2)]">{[kindLabel(glyphKindOf(item)), size].filter(Boolean).join(' · ')}</p>
      </div>
      {hasBlob(item.type) ? (
        <button type="button" onClick={() => downloadItems([item])} className={OUTLINED_LINK}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </button>
      ) : (
        <button type="button" onClick={() => router.history.push(hrefOf(item))} className={OUTLINED_LINK}>
          Open
        </button>
      )}
    </div>
  );
}
