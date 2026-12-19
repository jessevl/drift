/**
 * @file Filmstrip.tsx
 * @description The strip of the folder's items under Quick Look: a real thumbnail for each (a photo's or video's, a PDF's first page, a page's opening lines on a small sheet, otherwise the glyph), the current one larger with a coral bar under it that slides to the next cell when you step, and "n of total" at the end. Only the cells near the current one are drawn, so a folder of 50,000 items costs the same as one of 12.
 *
 * The bar is one element moved with a transform, so it travels between cells instead of appearing under each; with reduced motion it jumps.
 * Used by: QuickLook.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { ItemGlyph } from '@/items/ItemGlyph';
import { shownName } from '@/items/registry';
import { isSolidPicture } from './solidPicture';
import { useVideoStripBackfill } from '@/items/video/useVideoStripBackfill';
import type { Item } from '@/items/types';

const REACH = 40;

function Cell({ item, current, onPick }: { item: Item; current: boolean; onPick: () => void }) {
  const thumb = useThumbUrl(item, 's');
  // A thumbnail the server could not make (a blank or missing image), or one flat colour (a document's embedded picture), leaves the type's tile, never a bare grey one.
  const [broken, setBroken] = useState<string | null>(null);
  const picture = thumb !== null && broken !== thumb;
  // A tile with its own glyph is a light card, not a dimmed grey one: the type stays readable.
  const hasPicture = picture || Boolean(item.excerpt);
  // A document's first page is mostly white paper at this size: its type's glyph sits on it, so it reads as a PDF and not as a blank tile.
  const page = picture && !/^(image|video)\//.test(item.mime);
  // A video the server has no poster for gets one made in the browser, as on its tile.
  useVideoStripBackfill(item, item.mime.startsWith('video/') && !picture);
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={shownName(item.name, item.type)}
      aria-current={current ? 'true' : undefined}
      data-testid="filmstrip-cell"
      className={`relative flex flex-none items-center justify-center overflow-hidden rounded-[9px] transition-opacity duration-[var(--dur-base)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${hasPicture ? 'bg-[var(--paper-2)]' : 'bg-white'} ${current ? 'h-12 w-16' : `h-10 w-[52px] pointer-coarse:h-11 hover:opacity-100 ${hasPicture && !page ? 'opacity-70' : 'opacity-90'}`}`}
    >
      {picture ? (
        <>
          <img src={thumb} alt="" className="h-full w-full object-cover" draggable={false} onError={() => setBroken(thumb)} onLoad={(event) => (page && isSolidPicture(event.currentTarget) ? setBroken(thumb) : undefined)} />
          {page ? (
            <span aria-hidden="true" data-testid="filmstrip-kind" className="pointer-events-none absolute bottom-0.5 left-0.5 flex">
              <ItemGlyph item={item} size="sm" />
            </span>
          ) : null}
        </>
      ) : item.excerpt ? (
        <span aria-hidden="true" className="h-full w-full overflow-hidden bg-[var(--paper)] p-1 text-left text-[5px] leading-[6px] text-[var(--ink-2)]">
          {item.excerpt.slice(0, 160)}
        </span>
      ) : (
        <ItemGlyph item={item} size="md" />
      )}
    </button>
  );
}

interface FilmstripProps {
  items: readonly Item[];
  index: number;
  onPick: (index: number) => void;
  /** Extra text after the count ("Page 1 of 4"). */
  detail?: string | null;
  /** The items are a window of a longer list: only the extra detail shows, not "n of total". */
  partial?: boolean;
}

export function Filmstrip({ items, index, onPick, detail, partial = false }: FilmstripProps) {
  const from = Math.max(0, index - REACH);
  const shown = items.slice(from, index + REACH + 1);
  const current = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);

  // The current cell stays in the middle of the strip, and the bar moves under it.
  useLayoutEffect(() => {
    const cell = current.current;
    if (!cell) return;
    // The strip is scrolled by hand: scrollIntoView also scrolls every ancestor and took 8 ms a press in a held arrow key.
    const strip = scroller.current;
    if (strip) strip.scrollLeft = cell.offsetLeft - (strip.clientWidth - cell.offsetWidth) / 2;
    setBar({ left: cell.offsetLeft, width: cell.offsetWidth });
  }, [index, from]);

  return (
    <div role="group" data-testid="filmstrip" aria-label="Items in this folder" className="flex max-w-[min(100%,34rem)] flex-none items-end gap-2 rounded-[20px] bg-white/10 px-3 py-2 shadow-[0_0_0_1px_rgb(255_255_255/0.08)] backdrop-blur-xl">
      <div ref={scroller} className="relative min-w-0 overflow-x-auto pb-[9px] [mask-image:linear-gradient(to_right,transparent,#000_10px,#000_calc(100%-10px),transparent)] [scrollbar-width:none]">
        <div className="relative flex items-end gap-2 px-2.5">
          {shown.map((item, offset) => (
            <div key={item.id} ref={from + offset === index ? current : undefined} className="flex-none">
              <Cell item={item} current={from + offset === index} onPick={() => onPick(from + offset)} />
            </div>
          ))}
          {bar ? (
            <span
              aria-hidden="true"
              data-testid="filmstrip-bar"
              className="pointer-events-none absolute -bottom-[7px] left-0 h-[3px] w-[22px] rounded-full bg-[var(--coral)] transition-transform duration-[var(--dur-base)] ease-[var(--spring)]"
              style={{ transform: `translateX(${bar.left + (bar.width - 22) / 2}px)` }}
            />
          ) : null}
        </div>
      </div>
      {partial && !detail ? null : (
        <span data-testid="filmstrip-count" className="flex-none whitespace-nowrap pb-2 pl-1.5 pr-1.5 text-[12.5px] tabular-nums text-white/65">
          {partial ? detail : `${index + 1} of ${items.length}${detail ? ` · ${detail}` : ''}`}
        </span>
      )}
    </div>
  );
}
