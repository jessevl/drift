/**
 * @file OutlineRail.tsx
 * @description The rail on the right of a page: "On this page" (its headings, the section being read highlighted, a click scrolls there) and "Linked from" (the items whose documents link to this page). Where the margin is too narrow the rail is not drawn and the backlinks follow the page instead.
 *
 * Used by: PageBody.
 */
import { useEffect, useRef, useState } from 'react';
import { currentSection, type OutlineEntry } from '@/editor/outline/outline';
import { useOutlineStore } from '@/editor/outline/outlineStore';
import { ItemGlyph } from '@/items/ItemGlyph';
import { hrefOf } from '@/items/hrefs';
import { asListed } from '@/items/pageFolders';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { AppLink } from '@frameer/shell/AppLink';

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
/** The reading line below the top of the view: the section whose heading passed it is the current one. */
const READING_LINE = 120;
const NONE: readonly OutlineEntry[] = [];

/** The nearest ancestor that scrolls, which is where the page's own scroll position lives. */
function scrollParentOf(element: HTMLElement): HTMLElement | Window {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return window;
}

function headingElement(blockId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-yoopta-block-id="${CSS.escape(blockId)}"]`);
}

/** The index of the heading being read, following the scroll position of the page. */
function useActiveSection(entries: readonly OutlineEntry[], anchor: React.RefObject<HTMLElement | null>): number {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const host = anchor.current;
    if (!host || entries.length === 0) return undefined;
    // The first reading waits until the browser is idle: it reads the style of every ancestor and the place of every heading, which forces a layout
    // of the page just built, and ran in the same task as the editor's mount (one 60 ms long task on a first open).
    let scroller: HTMLElement | Window | null = null;
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (!scroller) return;
      const base = scroller instanceof HTMLElement ? scroller.getBoundingClientRect().top : 0;
      const tops = entries.map((entry) => (headingElement(entry.blockId)?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY) - base);
      setActive(currentSection(tops, READING_LINE));
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    const start = () => {
      scroller = scrollParentOf(host);
      measure();
      scroller.addEventListener('scroll', schedule, { passive: true });
    };
    const hasIdle = typeof window.requestIdleCallback === 'function';
    const idleHandle = hasIdle ? window.requestIdleCallback(start, { timeout: 400 }) : window.setTimeout(start, 120);
    return () => {
      if (hasIdle) window.cancelIdleCallback(idleHandle);
      else window.clearTimeout(idleHandle);
      scroller?.removeEventListener('scroll', schedule);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [entries, anchor]);
  return active;
}

function goTo(blockId: string) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  headingElement(blockId)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

export function Outline({ itemId }: { itemId: string }) {
  const entries = useOutlineStore((s) => (s.itemId === itemId ? s.entries : NONE));
  const anchor = useRef<HTMLElement>(null);
  const active = useActiveSection(entries, anchor);
  return (
    <nav ref={anchor} aria-label="On this page" className="flex flex-col gap-2">
      <span className={KICKER}>On this page</span>
      {entries.length === 0 ? <span className="text-[13px] text-[var(--ink-2)]">Headings show up here.</span> : null}
      {entries.map((entry, index) => (
        <button
          key={entry.blockId}
          type="button"
          aria-current={index === active ? 'location' : undefined}
          onClick={() => goTo(entry.blockId)}
          style={{ paddingLeft: 10 + (entry.level - 1) * 10 }}
          className={`truncate border-l-2 py-0.5 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            index === active ? 'border-[var(--coral)] font-semibold text-[var(--ink)]' : 'border-[var(--line)] text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {entry.text}
        </button>
      ))}
    </nav>
  );
}

export function Backlinks({ links, className = '' }: { links: readonly Item[] | null; className?: string }) {
  if (links === null || links.length === 0) return null;
  return (
    <nav aria-label="Linked from" data-testid="page-backlinks" className={`flex flex-col gap-2 ${className}`}>
      <span className={KICKER}>Linked from</span>
      {links.map((link) => {
        const listed = asListed(link);
        return (
          <AppLink key={link.id} href={hrefOf(link)} className="flex items-center gap-2 rounded text-[13px] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            <span className="flex-shrink-0">
              <ItemGlyph item={listed} size="sm" />
            </span>
            <span className="min-w-0 truncate">
              <ItemName name={listed.name} type={listed.type} />
            </span>
          </AppLink>
        );
      })}
    </nav>
  );
}

/**
 * The compact rail for a laptop (the stage too narrow for the full rail): a slim column of heading ticks in the right margin, the one being read in coral. Hover or keyboard focus opens the full outline in a card over the margin and the page's edge; a click on a heading scrolls there and the card closes with the pointer.
 */
export function OutlineTicks({ itemId }: { itemId: string }) {
  const entries = useOutlineStore((s) => (s.itemId === itemId ? s.entries : NONE));
  const anchor = useRef<HTMLDivElement>(null);
  const active = useActiveSection(entries, anchor);
  if (entries.length === 0) return null;
  return (
    <aside aria-label="Page outline" data-testid="page-rail-compact" className="absolute left-full top-0 ml-3 h-full w-8">
      <div ref={anchor} className="group sticky top-[calc(var(--stage-top)+24px)] pt-14">
        {/* The ticks are the rail's closed state; focusing the button or pointing at it opens the card. */}
        <button type="button" aria-label="On this page" className="peer flex w-8 flex-col items-end gap-[7px] rounded py-2 pr-1 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          {entries.map((entry, index) => (
            <span key={entry.blockId} aria-hidden="true" className={`h-[2px] rounded-full ${index === active ? 'bg-[var(--coral)]' : 'bg-[var(--line-2)]'}`} style={{ width: Math.max(8, 20 - (entry.level - 1) * 6) }} />
          ))}
        </button>
        <div className="invisible absolute right-8 top-14 z-20 w-[240px] max-h-[60vh] overflow-y-auto rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-3 opacity-0 shadow-[var(--shadow-float)] transition-opacity duration-[var(--dur-quick)] group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
          <Outline itemId={itemId} />
        </div>
      </div>
    </aside>
  );
}

/**
 * The rail itself, in the right margin outside the centered column: it hangs off the column's right edge and sticks below the docked bar while the page scrolls.
 * The page decides whether it fits (see `PageBody`); it is not rendered where it would not.
 */
export function OutlineRail({ itemId, links }: { itemId: string; links: readonly Item[] | null }) {
  return (
    <aside aria-label="Page outline" data-testid="page-rail" className="absolute left-full top-0 ml-5 h-full w-[200px]">
      <div className="sticky top-[calc(var(--stage-top)+24px)] flex flex-col gap-6 pt-14">
        <Outline itemId={itemId} />
        <Backlinks links={links} />
      </div>
    </aside>
  );
}
