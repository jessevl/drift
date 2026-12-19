/**
 * @file PagePreview.tsx
 * @description The page type's Preview (side panel) and Embed (inside another page) slots: the first blocks of the page as the server derived them (`previewStructured`), or a card with the excerpt. The blocks are fetched when the preview shows, as listings never carry them.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCardRichPreview.tsx
 *
 * Used by: PageSlots (the registry's Preview and Embed slots).
 */
import { useEffect, useState } from 'react';
import { pb } from '@/api';
import { ItemGlyph } from '@/items/ItemGlyph';
import { relativeTime } from '@/lib/format';
import { useItemsStore } from '@/stores/itemsStore';
import { ItemName } from '@/items/ui/ItemName';

interface Leaf {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}
interface PreviewBlock {
  id: string;
  type: string;
  depth: number;
  checked?: boolean;
  children: Leaf[];
}

const isBlock = (value: unknown): value is PreviewBlock => typeof value === 'object' && value !== null && 'type' in value && 'children' in value && Array.isArray((value as { children: unknown }).children);

/** The derived blocks of a page, or none while loading and when the page cannot be fetched (offline). */
function usePreviewBlocks(itemId: string): PreviewBlock[] {
  const [loaded, setLoaded] = useState<{ itemId: string; blocks: PreviewBlock[] } | null>(null);
  useEffect(() => {
    let current = true;
    pb.collection('items')
      .getOne(itemId, { fields: 'previewStructured' })
      .then((record) => {
        const raw: unknown = record.previewStructured;
        if (current) setLoaded({ itemId, blocks: Array.isArray(raw) ? raw.filter(isBlock) : [] });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [itemId]);
  return loaded?.itemId === itemId ? loaded.blocks : [];
}

function Block({ block }: { block: PreviewBlock }) {
  const text = block.children.map((leaf, i) => (
    <span key={i} className={`${leaf.bold ? 'font-semibold' : ''} ${leaf.italic ? 'italic' : ''} ${leaf.code ? 'font-mono text-[0.92em]' : ''}`}>
      {leaf.text}
    </span>
  ));
  const indent = { paddingLeft: block.depth * 14 };
  if (block.type.startsWith('Heading')) return <p style={indent} className="text-[13px] font-semibold text-[var(--ink)]">{text}</p>;
  if (block.type === 'TodoList') {
    return (
      <p style={indent} className="flex items-start gap-1.5 text-[12.5px] text-[var(--ink-2)]">
        <span aria-hidden="true">{block.checked ? '☑' : '☐'}</span>
        <span className={block.checked ? 'line-through' : ''}>{text}</span>
      </p>
    );
  }
  if (block.type === 'BulletedList' || block.type === 'NumberedList') return <p style={indent} className="text-[12.5px] text-[var(--ink-2)]">• {text}</p>;
  return <p style={indent} className="text-[12.5px] text-[var(--ink-2)]">{text}</p>;
}

/** The first blocks of a page. */
export function PagePreviewBlocks({ itemId }: { itemId: string }) {
  const blocks = usePreviewBlocks(itemId);
  if (blocks.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5" data-testid="page-preview-blocks">
      {blocks.map((block) => (
        <Block key={block.id} block={block} />
      ))}
    </div>
  );
}

/** The Embed card: glyph, name, when it changed, and the first blocks (the excerpt until they arrive). */
export function PageEmbedCard({ itemId }: { itemId: string }) {
  const item = useItemsStore((s) => s.byId[itemId]);
  const blocks = usePreviewBlocks(itemId);
  if (!item) return null;
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-3">
        <ItemGlyph item={item} size="lg" />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold text-[var(--ink)]"><ItemName name={item.name} type={item.type} /></div>
          <div data-testid="item-time" className="text-[12.5px] text-[var(--ink-2)]">Edited {relativeTime(item.updated)}</div>
        </div>
      </div>
      {blocks.length > 0 ? <PagePreviewBlocks itemId={itemId} /> : item.excerpt ? <p className="line-clamp-3 text-[13px] text-[var(--ink-2)]">{item.excerpt}</p> : null}
    </div>
  );
}
