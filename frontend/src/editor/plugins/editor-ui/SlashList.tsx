/**
 * @file SlashList.tsx
 * @description The slash menu's look, apart from any editor: the frame fixed to the viewport at the caret (below it when there is
 * room, above it when not, inside the part of the window the keyboard and the phone's format bar leave, under the docked bar), and
 * the one list inside it: a 30 px tile (a mono label for the headings, an icon otherwise), the name with the typed letters in coral
 * ink, a one-line hint while filtering, the markdown shortcut at the right, group labels only while nothing is typed, and the key
 * hints at the foot. The editor around it owns the entries, the highlighted row and the keys.
 * Used by: page-editor's slash menu.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { hueChipStyle, type HueName } from '@frameer/lib/hues';
import { headingsFor } from './slashGroups';
import { placeMenu } from './slashPlacement';

/** One row of the list. */
export interface SlashRow {
  id: string;
  title: string;
  icon: ReactNode;
  description?: string;
  group?: string;
  /** Indexes of the title's letters the typed query matched (they show in coral ink). */
  matched?: readonly number[];
  /** The markdown shortcut that makes the block, if any. */
  shortcut?: string;
  tint?: HueName;
  /** An AI entry: its tile takes the AI mark's tint. */
  ai?: boolean;
  disabled?: boolean;
}

const HEADING = 'px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';

function Title({ title, matched }: { title: string; matched: readonly number[] }): ReactNode {
  if (matched.length === 0) return title;
  // Runs of matched letters share one coral <b>.
  const parts: ReactNode[] = [];
  let at = 0;
  while (at < title.length) {
    const on = matched.includes(at);
    let end = at + 1;
    while (end < title.length && matched.includes(end) === on) end++;
    const text = title.slice(at, end);
    parts.push(on ? <b key={at} className="font-bold text-[var(--coral-ink)]">{text}</b> : text);
    at = end;
  }
  return <>{parts}</>;
}

/** The letters of a plain title that a typed query covers as one run (used when the row carries no match of its own). */
function contiguous(title: string, search: string): number[] {
  const at = search === '' ? -1 : title.toLowerCase().indexOf(search.toLowerCase());
  return at < 0 ? [] : Array.from({ length: search.length }, (_, i) => at + i);
}

function iconStyle(tint: HueName | undefined, ai = false): CSSProperties {
  if (ai) return { background: 'var(--ai-fill)', color: 'var(--ai)' };
  return tint ? hueChipStyle(tint) : { background: 'var(--paper-3)', color: 'var(--ink)' };
}

/**
 * The part of the layout viewport a menu may use: under the docked bar (`--stage-top`) and above the on-screen keyboard (the
 * visual viewport's bottom) and the phone's format bar (`[data-floating-foot]`), so on a phone the menu sits above the keyboard.
 */
function usableArea(): { top: number; bottom: number } {
  const stageTop = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--stage-top')) || 0;
  const visual = window.visualViewport;
  const top = Math.max(stageTop, visual?.offsetTop ?? 0);
  let bottom = visual ? Math.min(window.innerHeight, visual.offsetTop + visual.height) : window.innerHeight;
  for (const foot of document.querySelectorAll<HTMLElement>('[data-floating-foot]')) {
    const rect = foot.getBoundingClientRect();
    if (rect.height > 0 && rect.top > top) bottom = Math.min(bottom, rect.top);
  }
  return { top, bottom };
}

/**
 * Where the menu goes, kept current while it is open: the caret is read each time it moves, the page scrolls, the window or the
 * keyboard resizes, or the list changes (`search`). `null` until a caret rectangle is known (a caret in an empty block has none
 * yet), so the menu stays transparent rather than showing in the wrong place first.
 */
function useCaretPlacement(open: boolean, menu: RefObject<HTMLElement | null>, search: string): { left: number; top: number } | null {
  const [placed, setPlaced] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const update = () => {
      const element = menu.current;
      const selection = window.getSelection();
      const rect = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : null;
      if (!element || !rect || rect.height === 0) return;
      const area = usableArea();
      const next = placeMenu(rect, { width: element.offsetWidth, height: element.offsetHeight }, { width: window.innerWidth, height: area.bottom }, area.top);
      setPlaced((before) => (before && before.left === next.left && before.top === next.top ? before : { left: next.left, top: next.top }));
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    document.addEventListener('selectionchange', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
      document.removeEventListener('selectionchange', update);
      // The next opening starts hidden until its own caret is measured.
      setPlaced(null);
    };
    // The search text is a dependency so that the measure runs again as the list (and with it the caret) changes.
  }, [open, menu, search]);
  return placed;
}

/** The menu's frame: portalled, fixed at the caret, transparent until placed. `children` is the card. */
export function SlashFrame({ open, search, children }: { open: boolean; search: string; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const placed = useCaretPlacement(open, frame, search);
  return createPortal(
    <div ref={frame} data-testid="slash-frame" style={{ position: 'fixed', left: placed?.left ?? 0, top: placed?.top ?? 0, opacity: placed ? 1 : 0, pointerEvents: placed ? 'auto' : 'none', zIndex: 9999 }}>
      {children}
    </div>,
    document.body,
  );
}

interface SlashListProps {
  rows: readonly SlashRow[];
  selectedIndex: number;
  /** The typed query: group labels show only without one, hints only with one. */
  search: string;
  onHover: (index: number) => void;
  onChoose: (index: number) => void;
}

/** The list and its key hints (the card around them is the caller's). */
export function SlashList({ rows, selectedIndex, search, onHover, onChoose }: SlashListProps) {
  const searching = search.trim() !== '';
  const headings = headingsFor(rows.map((row) => row.group), searching);
  const selectedRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    selectedRow.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedIndex, rows]);
  return (
    <>
      <div role="listbox" aria-label="Insert a block" className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto p-2">
        {rows.length === 0 ? <p className="px-2 py-3 text-[13px] text-[var(--ink-2)]">No matching blocks found</p> : null}
        {rows.map((row, index) => {
          const on = index === selectedIndex;
          const heading = headings[index];
          return (
            <div key={row.id} className="contents">
              {heading ? <span className={HEADING}>{heading}</span> : null}
              <div
                ref={on ? selectedRow : undefined}
                role="option"
                aria-selected={on}
                aria-disabled={row.disabled || undefined}
                data-testid="slash-option"
                // The press must not take the focus (and on a phone the keyboard) from the page.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => (on ? undefined : onHover(index))}
                onClick={() => onChoose(index)}
                className={`flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-[10px] px-2 py-1 text-[13.5px] font-medium ${on ? 'bg-[var(--coral-soft)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : ''} ${row.disabled ? 'opacity-50' : ''}`}
              >
                <span aria-hidden="true" style={iconStyle(row.tint, row.ai === true)} className="flex h-[30px] w-[30px] flex-none items-center justify-center rounded-[9px] font-mono [&_svg]:h-4 [&_svg]:w-4">
                  {row.icon}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">
                    <Title title={row.title} matched={row.matched ?? contiguous(row.title, search.trim())} />
                  </span>
                  {searching && row.description ? (
                    <span data-testid="slash-hint" className="truncate text-[11.5px] font-normal text-[var(--ink-2)]">
                      {row.description}
                    </span>
                  ) : null}
                </span>
                {row.shortcut ? <span className="font-mono text-[11px] text-[var(--ink-2)]">{row.shortcut}</span> : null}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex h-[34px] flex-none items-center gap-3 border-t border-[var(--line)] px-3.5 text-[12px] text-[var(--ink-2)] max-sm:hidden">
        <Hint keys="↑↓" label="move" />
        <Hint keys="↵" label="insert" />
        <Hint keys="esc" label="close" />
      </div>
    </>
  );
}

function Hint({ keys, label }: { keys: string; label: string }) {
  return (
    <span>
      <b className="font-mono font-medium">{keys}</b> {label}
    </span>
  );
}
