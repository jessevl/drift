/**
 * @file ItemEmbedView.tsx
 * @description The item embed block's view (what it changes is the editor's, through callbacks): the embedded item as its type draws it (the registry's `Embed` slot), or as a card with glyph, name and metadata when the type has none. A header names the item, opens it, switches between card and inline, makes an inline copy of an image file (the reverse of the image block's Save to drive), and removes the block (never the item).
 *
 * An item that is not on this device (or was deleted) shows a dimmed placeholder.
 * Used by: page-editor's embed block.
 */
import { Suspense, useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ExternalLink, Copy, Image, Rows3, SquareStack, X } from '@/items/icons/lucide';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { listedNameOf } from '@/items/pageFolders';
import { getTypeDef, shownName } from '@/items/registry';
import type { Item } from '@/items/types';
import { PdfViewer } from '@/items/preview/PdfViewer';
import { relativeTime } from '@/lib/format';
import { fetchItem } from '@/api/itemsApi';
import { useAssetUrl } from '@/editor/assets';
import { useItemsStore } from '@/stores/itemsStore';
import type { EmbedDisplay, ItemEmbedElementProps } from './itemEmbedTypes';
import { ItemName } from '@/items/ui/ItemName';

const iconButton = 'flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

/** The card every type falls back to. */
function EmbedCard({ item }: { item: Item }) {
  return (
    <div className="flex items-center gap-3 px-3 py-3">
      <ItemGlyph item={item} size="lg" />
      <div className="min-w-0">
        <div className="text-sm font-medium text-[var(--ink)]"><ItemName name={item.name} type={item.type} /></div>
        <div className="truncate text-[12.5px] text-[var(--ink-2)]">
          {kindLabel(glyphKindOf(item))} · Edited {relativeTime(item.updated)}
        </div>
        {item.excerpt ? <div className="mt-1 line-clamp-2 text-[13px] text-[var(--ink-2)]">{item.excerpt}</div> : null}
      </div>
    </div>
  );
}

interface Props {
  /** The block's element props. */
  props: Partial<ItemEmbedElementProps>;
  readOnly: boolean;
  /** Merges props into the block's element (the display, a base embed's view and overrides). */
  onUpdate: (patch: Record<string, unknown>) => void;
  /** Removes the block (never the item). */
  onRemove: () => void;
  /** Swaps the embed of an image file for an image block holding a copy. */
  onInlineCopy: (item: Item) => void;
}

export function ItemEmbedView({ props: elementProps, readOnly, onUpdate, onRemove: remove, onInlineCopy }: Props) {
  const navigate = useNavigate();
  const { itemId, display = 'card', src, name, size } = elementProps;
  const inlineUrl = useAssetUrl(itemId ? null : src);
  const synced = useItemsStore((s) => (itemId ? s.byId[itemId] : undefined));
  // A file is not in the device's synced set (files are listed on demand), so an embed of one asks the server once for it.
  const [fetched, setFetched] = useState<Item | null>(null);
  useEffect(() => {
    if (!itemId || synced) return undefined;
    let live = true;
    fetchItem(itemId)
      .then((found) => live && setFetched(found && found.deleted === '' ? found : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [itemId, synced]);
  const item = synced ?? (fetched?.id === itemId ? fetched : undefined);
  const listedName = useItemsStore((s) => (item ? listedNameOf(item, s.byId) : ''));

  const setDisplay = (next: EmbedDisplay) => onUpdate({ display: next });
  const open = () => item && void navigate({ to: hrefOf(item) });

  // A PDF from before PDFs became embeds: an inline file with no item behind it.
  if (!itemId && src) {
    return (
      <div className="my-2" data-testid="item-embed-inline-file">
        <PdfViewer url={inlineUrl} name={name} size={size} readOnly={readOnly} />
      </div>
    );
  }

  if (!item) {
    return (
      <div className="yoopta-plugin-card my-1 flex items-center justify-between rounded-lg border border-dashed border-[var(--line-2)] px-3 py-2.5 text-sm italic text-[var(--ink-2)] opacity-70">
        <span>This item is not available</span>
        {!readOnly ? (
          <button type="button" onClick={remove} className={iconButton} aria-label="Remove the embed">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  }

  const typeDef = getTypeDef(item.type);
  // A preview is the type's picture of the item (a board's thumbnail), with nothing heavy loaded.
  const Embed = display === 'card' ? typeDef.Embed : display === 'preview' ? typeDef.Preview : undefined;
  return (
    <section aria-label={`Embedded ${shownName(item.name, item.type)}`} data-testid="item-embed" className="yoopta-plugin-card my-2 overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
      <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-1.5 text-[13px]">
        <ItemGlyph item={item} size="sm" />
        <b className="min-w-0 font-medium text-[var(--ink)]"><ItemName name={listedName} type={item.type} /></b>
        <span className="text-[var(--ink-2)]">· {kindLabel(glyphKindOf(item))}</span>
        <span className="flex-1" />
        {!readOnly ? (
          <>
            <button type="button" onClick={() => setDisplay('card')} aria-pressed={display === 'card'} className={iconButton} aria-label="Show as a card">
              <SquareStack className="h-4 w-4" aria-hidden="true" />
            </button>
            {typeDef.Preview && typeDef.Embed ? (
              <button type="button" onClick={() => setDisplay('preview')} aria-pressed={display === 'preview'} className={iconButton} aria-label="Show as a preview">
                <Image className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
            <button type="button" onClick={() => setDisplay('inline')} aria-pressed={display === 'inline'} className={iconButton} aria-label="Show as a link">
              <Rows3 className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        ) : null}
        {!readOnly && glyphKindOf(item) === 'image' ? (
          <button type="button" onClick={() => onInlineCopy(item)} className={iconButton} aria-label="Make inline copy" title="Make inline copy">
            <Copy className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" onClick={open} className={iconButton} aria-label={`Open ${shownName(item.name, item.type)}`}>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </button>
        {!readOnly ? (
          <button type="button" onClick={remove} className={iconButton} aria-label="Remove the embed (the item stays)">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {display === 'inline' ? null : Embed ? (
        <Suspense fallback={<EmbedCard item={item} />}>
          <Embed itemId={item.id} embed={{ props: elementProps as Record<string, unknown>, update: onUpdate, readOnly }} />
        </Suspense>
      ) : (
        <EmbedCard item={item} />
      )}
    </section>
  );
}
