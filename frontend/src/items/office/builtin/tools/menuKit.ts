/**
 * @file menuKit.ts
 * @description What the tool menus share besides their components: the entry type, the row and focus-ring classes, and the arrow-key handling (through every row and control in order, and through a grid by its columns).
 * Used by: menu.tsx, parts.tsx, the pills and the format tool rows.
 */
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import type { LineName } from '@frameer/icons/LineIcon';

/** "Ctrl" in shortcuts, or ⌘ on a Mac. */
export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

export const FOCUS_RING = 'focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

/** One entry of a tool menu: a row, or (with `node`) a block of other content. */
export interface MenuEntry {
  id: string;
  label?: string;
  line?: LineName;
  /** A drawing of its own in place of the line icon (a colour dot, a border style). */
  icon?: ReactNode;
  /** The label drawn in its own look. */
  labelStyle?: CSSProperties;
  /** A quiet second line under the label. */
  desc?: string;
  /** A quiet example at the end of the row, in the text face. */
  example?: string;
  /** The shortcut, in the mono face. */
  hint?: string;
  /** One of a set: a check when true. */
  checked?: boolean;
  /** With `checked`: a switch that is on or off on its own (`menuitemcheckbox`) rather than one choice of a set. */
  toggle?: boolean;
  disabled?: boolean;
  danger?: boolean;
  /** One of Drift's own additions to the editor. */
  drift?: boolean;
  /** A quiet heading above this entry. */
  heading?: string;
  /** A rule above this entry. */
  divider?: boolean;
  onClick?: () => void;
  /** Leave the menu open after the entry ran. */
  keepOpen?: boolean;
  /** An inline submenu, opened under the row. */
  children?: MenuEntry[];
  /** A block of other content in place of a row; it gets the function that closes the menu. */
  node?: (close: () => void) => ReactNode;
}

/** The focusable things of a menu, in order: rows, grid cells, fields and buttons. */
const FOCUSABLE = '[data-menu-item]:not(:disabled)';

/** Drift's menu row (the item menu's). */
export const ROW = `flex min-h-[30px] w-full items-center gap-2 rounded-[var(--radius-glyph)] px-2 py-1 text-left text-[13px] font-medium outline-none pointer-coarse:min-h-11 focus-visible:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] enabled:hover:bg-[var(--hover)] disabled:opacity-45`;

/**
 * Moves the focus with the arrow keys: through the focusable things in order, and inside a grid (`data-menu-grid` with
 * `data-cols`) up and down by its columns.
 */
export function onMenuKeys(event: KeyboardEvent<HTMLElement>): void {
  const root = event.currentTarget;
  const target = event.target as HTMLElement;
  if (target.tagName === 'INPUT' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End')) return;
  const all = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
  const index = all.indexOf(target);
  const go = (i: number) => {
    event.preventDefault();
    all[(i + all.length) % all.length]?.focus({ preventScroll: false });
  };
  const grid = target.closest<HTMLElement>('[data-menu-grid]');
  const cols = Number(grid?.dataset.cols ?? 0);
  if (grid && cols > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    const cells = Array.from(grid.querySelectorAll<HTMLElement>(FOCUSABLE));
    const at = cells.indexOf(target);
    const next = at + (event.key === 'ArrowDown' ? cols : -cols);
    if (next >= 0 && next < cells.length) {
      event.preventDefault();
      cells[next]?.focus();
      return;
    }
    // Off the grid's edge: on to the thing after (or before) the grid.
    const edge = event.key === 'ArrowDown' ? cells[cells.length - 1] : cells[0];
    return go(all.indexOf(edge ?? target) + (event.key === 'ArrowDown' ? 1 : -1));
  }
  switch (event.key) {
    case 'ArrowDown':
      return go(index + 1);
    case 'ArrowUp':
      return go(index < 0 ? -1 : index - 1);
    case 'ArrowRight':
      if (grid) return go(index + 1);
      return;
    case 'ArrowLeft':
      if (grid) return go(index - 1);
      return;
    case 'Home':
      return go(0);
    case 'End':
      return go(-1);
  }
}

/** Focuses the checked row, else the first thing of a menu that just opened. */
export function focusFirst(root: HTMLElement | null): void {
  if (!root) return;
  const checked = root.querySelector<HTMLElement>('[data-menu-item][aria-checked="true"], [data-menu-item][aria-pressed="true"]');
  (checked ?? root.querySelector<HTMLElement>(FOCUSABLE))?.focus({ preventScroll: true });
}

