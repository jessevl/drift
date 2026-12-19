/**
 * @file GalleryView.tsx
 * @description The gallery view: a grid of cards, each with a cover (the first image of an attachment field, or the cover of the page a page field links to; cropped or fitted), the row's title and a few chosen fields. Card size is small, medium or large. Conditional colors tint the card body; a click opens the row.
 * Used by: the base view.
 */
import { useMemo, useState } from 'react';
import { useRowColors } from '../colors';
import { CardBody } from './CardBody';
import { WindowJumpBar } from './WindowJumpBar';
import { CardCover } from './CardCover';
import { cardFieldsOf } from './cards';
import type { ViewSurfaceProps } from './types';
import { galleryConfig } from './viewConfig';

const MIN_WIDTH = { small: 160, medium: 240, large: 340 } as const;
const COVER_HEIGHT = { small: 96, medium: 150, large: 220 } as const;

export function GalleryView({ doc, view, fields, rows, onExpand, hasMore, onLoadMore, windowed }: ViewSurfaceProps) {
  const cfg = useMemo(() => galleryConfig(doc, view), [doc, view]);
  const colors = useRowColors(doc, view);
  const cover = doc.fields[cfg.coverField];
  const cardFields = useMemo(() => cardFieldsOf(doc, fields, cfg.cardFields, [cfg.coverField]), [doc, fields, cfg.cardFields, cfg.coverField]);
  const [limit, setLimit] = useState(120);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--paper-2)] p-3" data-testid="gallery">
      {windowed ? <WindowJumpBar windowed={windowed} loaded={rows.length} /> : null}
      <ul className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${MIN_WIDTH[cfg.size]}px, 1fr))` }}>
        {rows.slice(0, limit).map((row) => {
          const tint = colors.row(row);
          return (
            <li key={row.id}>
              <button
                type="button"
                data-testid="gallery-card"
                onClick={() => onExpand(row.id)}
                className="flex h-full w-full flex-col overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] text-left hover:border-[var(--line-2)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
              >
                {cover ? <CardCover row={row} field={cover} height={COVER_HEIGHT[cfg.size]} fit={cfg.fit} testId="gallery-cover" /> : null}
                <span style={tint} className="flex flex-1 flex-col gap-1 p-2.5">
                  <CardBody doc={doc} row={row} fields={cardFields} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {rows.length > limit ? (
        <button type="button" onClick={() => setLimit(limit + 120)} className="mt-3 h-8 rounded-md border border-[var(--line)] px-3 text-[13px] text-[var(--ink-2)]">
          Show more
        </button>
      ) : null}
      {hasMore && rows.length <= limit ? (
        <button type="button" onClick={onLoadMore} className="mt-3 h-8 rounded-md border border-[var(--line)] px-3 text-[13px] text-[var(--ink-2)]">
          Load more rows
        </button>
      ) : null}
    </div>
  );
}
