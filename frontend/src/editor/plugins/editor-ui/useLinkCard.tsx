/**
 * @file useLinkCard.tsx
 * @description The small card of an inline link: its page name (or task title, or the address of an outside link) with Open and Copy link. On a desktop it shows after the pointer rests on the link for a moment and stays while the pointer is on the card; on touch a tap on the link shows it. Cmd/Ctrl+click still follows the link at once.
 * An editor that can change links passes `edit` and `remove`, and the card offers "Edit link" and "Remove link" too (page-editor).
 * Used by: page-editor's text chrome.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { toastSuccess, toastError } from '@frameer/components';
import { itemIdOfInlineUrl } from '@/editor/setup/inlineLink';
import { shownName } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';
import { useTasksStore } from '@/stores/tasksStore';

const HOVER_MS = 350;
const LEAVE_MS = 250;
const CARD_WIDTH = 280;

interface Shown {
  anchor: HTMLAnchorElement;
  href: string;
  top: number;
  left: number;
}

/** What the card says about the link: the page's or task's name and what it is, else the address. */
export function describeLink(href: string): { title: string; meta: string } {
  const id = itemIdOfInlineUrl(href);
  if (id) {
    const item = useItemsStore.getState().byId[id];
    if (item) return { title: shownName(item.name, item.type), meta: item.type === 'page' ? 'Page' : 'Item' };
    const task = useTasksStore.getState().tasksById[id];
    if (task) return { title: task.title, meta: 'Task' };
    return { title: 'Item not found', meta: 'It may have been deleted' };
  }
  try {
    const url = new URL(href);
    return { title: url.hostname.replace(/^www\./, ''), meta: href };
  } catch {
    return { title: href, meta: 'Link' };
  }
}

interface Options {
  areaRef: RefObject<HTMLElement | null>;
  /** Opens an inline link to an item or task; false when the address is not one. */
  follow: (anchor: HTMLAnchorElement) => boolean;
  /** Opens the editor's field for this link's address (only where links can be changed). */
  edit?: (anchor: HTMLAnchorElement) => void;
  /** Removes this link, keeping its text. */
  remove?: (anchor: HTMLAnchorElement) => void;
}

export function useLinkCard({ areaRef, follow, edit, remove }: Options): ReactNode {
  const [shown, setShown] = useState<Shown | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerType = useRef('mouse');
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const hide = useCallback(() => {
    clear();
    setShown(null);
  }, []);
  const hideSoon = useCallback(() => {
    clear();
    timer.current = setTimeout(() => setShown(null), LEAVE_MS);
  }, []);

  const showFor = useCallback((anchor: HTMLAnchorElement) => {
    const href = anchor.getAttribute('href') ?? '';
    if (href === '') return;
    const rect = anchor.getBoundingClientRect();
    setShown({ anchor, href, top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - CARD_WIDTH - 8)) });
  }, []);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return undefined;
    const linkAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null);
    const onOver = (event: MouseEvent) => {
      if (pointerType.current === 'touch') return;
      const anchor = linkAt(event.target);
      if (!anchor) return;
      clear();
      timer.current = setTimeout(() => showFor(anchor), HOVER_MS);
    };
    const onOut = (event: MouseEvent) => {
      const anchor = linkAt(event.target);
      if (!anchor || anchor.contains(event.relatedTarget as Node | null)) return;
      hideSoon();
    };
    const onPointerDown = (event: PointerEvent) => {
      pointerType.current = event.pointerType;
    };
    const onClick = (event: MouseEvent) => {
      const anchor = linkAt(event.target);
      if (!anchor || event.metaKey || event.ctrlKey) return;
      if (pointerType.current !== 'touch') return;
      // A tap shows the card instead of only placing the caret.
      event.preventDefault();
      showFor(anchor);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key.length === 1) setShown(null);
    };
    area.addEventListener('mouseover', onOver);
    area.addEventListener('mouseout', onOut);
    area.addEventListener('pointerdown', onPointerDown, true);
    area.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', hide, true);
    return () => {
      area.removeEventListener('mouseover', onOver);
      area.removeEventListener('mouseout', onOut);
      area.removeEventListener('pointerdown', onPointerDown, true);
      area.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', hide, true);
      clear();
    };
  }, [areaRef, showFor, hide, hideSoon]);

  // A tap elsewhere closes the card.
  useEffect(() => {
    if (!shown) return undefined;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('[data-testid="link-card"]')) setShown(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [shown]);

  if (!shown) return null;
  const { title, meta } = describeLink(shown.href);
  const absolute = itemIdOfInlineUrl(shown.href) ? `${window.location.origin}${shown.href}` : shown.href;
  const open = () => {
    if (!follow(shown.anchor) && /^https?:/i.test(shown.href)) window.open(shown.href, '_blank', 'noopener,noreferrer');
    hide();
  };
  const copy = () => {
    void navigator.clipboard.writeText(absolute).then(
      () => toastSuccess('Link copied'),
      () => toastError('Could not copy the link'),
    );
    hide();
  };
  const button = 'h-9 flex-1 rounded-full text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
  return createPortal(
    <div
      data-testid="link-card"
      role="dialog"
      aria-label="Link"
      style={{ top: shown.top, left: shown.left, width: CARD_WIDTH }}
      onMouseEnter={clear}
      onMouseLeave={hideSoon}
      className="float-surface fixed z-[9999] flex max-w-[calc(100vw-16px)] flex-col gap-2 rounded-[var(--radius-card)] p-3"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-[var(--ink)]">{title}</p>
        <p className="truncate text-xs text-[var(--ink-2)]">{meta}</p>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={open} className={`${button} bg-[var(--color-button-primary-bg)] text-[var(--color-button-primary-text)] hover:bg-[var(--color-button-primary-bg-hover)]`}>
          Open
        </button>
        <button type="button" onClick={copy} className={`${button} border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--hover)]`}>
          Copy link
        </button>
      </div>
      {edit || remove ? (
        <div className="flex gap-2">
          {edit ? (
            <button type="button" onClick={() => {
                hide();
                edit(shown.anchor);
              }} className={`${button} text-[var(--ink)] hover:bg-[var(--hover)]`}>
              Edit link
            </button>
          ) : null}
          {remove ? (
            <button type="button" onClick={() => {
                hide();
                remove(shown.anchor);
              }} className={`${button} text-[var(--ink)] hover:bg-[var(--hover)]`}>
              Remove link
            </button>
          ) : null}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
