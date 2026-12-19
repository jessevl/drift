/**
 * @file PageFind.tsx
 * @description Find in page: Cmd/Ctrl+F on a page opens a small bar under the docked bar instead of the browser's (which an installed app lacks). Matches are highlighted in the text (CSS highlights, no DOM changes), the bar says "3 of 12", Enter and Shift+Enter step through them, Escape closes it. The search runs a moment after typing stops and only walks the text nodes, so a 3,000-word page stays smooth.
 * Used by: PageBody.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, ChevronUp, X } from '@/items/icons/lucide';
import { clearMatches, findRanges, paintMatches, revealMatch } from './findInPage';

const BUTTON = 'flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-40';
/** How long typing must pause before the page is searched. */
const DEBOUNCE_MS = 120;

export function PageFind({ bodyRef }: { bodyRef: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(0);
  const [current, setCurrent] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const ranges = useRef<Range[]>([]);

  // Where the caret was when the bar opened: Escape gives it back there, so the next keystroke is not lost.
  const returnTo = useRef<{ range: Range | null; element: HTMLElement | null }>({ range: null, element: null });

  const close = useCallback(() => {
    setOpen(false);
    clearMatches();
    ranges.current = [];
  }, []);

  const closeAndReturn = useCallback(() => {
    close();
    const { range, element } = returnTo.current;
    const target = element?.isConnected ? element : bodyRef.current?.querySelector<HTMLElement>('[data-testid="page-editor-surface"] [contenteditable="true"]');
    target?.focus({ preventScroll: true });
    const selection = window.getSelection();
    if (selection && range && target?.contains(range.startContainer)) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }, [close, bodyRef]);

  // Cmd/Ctrl+F opens the bar (or selects its text when it is open) wherever on the page the focus is.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      if (document.activeElement !== input.current) {
        const selection = window.getSelection();
        const active = document.activeElement;
        returnTo.current = {
          range: selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null,
          element: active instanceof HTMLElement && active.closest('[data-testid="page-editor-surface"]') ? active : null,
        };
      }
      // The field exists and has the focus before this handler returns: keys typed with no pause after Ctrl+F (a fast typist, a text expander) go into it, not into the page behind (a frame later was too late: the first letters landed in the heading).
      flushSync(() => setOpen(true));
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearMatches();
    };
  }, []);

  const search = useCallback(
    (text: string, keep: number) => {
      const area = bodyRef.current?.querySelector<HTMLElement>('[data-testid="page-editor-surface"]');
      ranges.current = area ? findRanges(area, text) : [];
      const next = ranges.current.length === 0 ? 0 : Math.min(keep, ranges.current.length - 1);
      setCount(ranges.current.length);
      setCurrent(next);
      if (ranges.current.length === 0) clearMatches();
      else {
        paintMatches(ranges.current, next);
        revealMatch(ranges.current[next]);
      }
    },
    [bodyRef],
  );

  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setTimeout(() => search(query, 0), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, query, search]);

  const step = (delta: number) => {
    // The page may have been edited since the last search: look again, then move.
    const before = current;
    search(query, 0);
    const total = ranges.current.length;
    if (total === 0) return;
    const next = (before + delta + total) % total;
    setCurrent(next);
    paintMatches(ranges.current, next);
    revealMatch(ranges.current[next]);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAndReturn();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
  };

  if (!open) return null;
  return (
    <div className="pointer-events-none sticky top-[calc(var(--stage-top)+8px)] z-30 h-0 w-full">
      <div role="search" aria-label="Find in page" className="pointer-events-auto absolute right-4 top-0 flex h-10 items-center gap-1 rounded-full border border-[var(--line-2)] bg-[var(--paper)] pl-4 pr-1.5 shadow-[var(--shadow-float)]">
        <input
          ref={input}
          aria-label="Find in page"
          value={query}
          placeholder="Find in page"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          className="w-44 bg-transparent text-[14px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
        />
        <span aria-live="polite" className="min-w-[4.5rem] text-right text-[12px] tabular-nums text-[var(--ink-2)]">
          {query.trim() === '' ? '' : count === 0 ? 'No matches' : `${current + 1} of ${count}`}
        </span>
        <button type="button" aria-label="Previous match" disabled={count === 0} onClick={() => step(-1)} className={BUTTON}>
          <ChevronUp size={16} />
        </button>
        <button type="button" aria-label="Next match" disabled={count === 0} onClick={() => step(1)} className={BUTTON}>
          <ChevronDown size={16} />
        </button>
        <button type="button" aria-label="Close find" onClick={close} className={BUTTON}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
