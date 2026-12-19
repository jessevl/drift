/**
 * @file parts.tsx
 * @description Small pieces the whiteboard toolbar is built from: an icon button, a divider, a color chip, a button that opens a panel of choices (style pickers) and a button that opens a menu of actions or options.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (TOOLS, Dropdown)
 *
 * Restyled to Drift's tokens: buttons are 32 px rounded squares (44 px on a phone), the active tool is coral-soft with a
 * coral icon (coral marks the current tool and nothing else), menus are the shared `FloatingPanel` and `MenuList`.
 * Every button carries `data-toolbar-item`, which is how the toolbar's roving focus finds it.
 * Used by: WhiteboardToolbar, the toolbar groups.
 */
import { useState, type ReactNode } from 'react';
import type { LucideIcon } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';

import { focusRing } from './styles';

const BOX = { md: 'h-8 w-8', lg: 'h-11 w-11' } as const;

interface IconButtonProps {
  icon: LucideIcon;
  label: string;
  /** Gets the button, so actions that press an Excalidraw shortcut can find their board. */
  onClick: (button: HTMLButtonElement, event: { detail: number }) => void;
  pressed?: boolean;
  disabled?: boolean;
  shortcut?: string;
  /** `lg` is the 44 px phone target. */
  size?: 'md' | 'lg';
}

/** An icon button. `pressed` marks the current tool or a toggle that is on. */
export function IconButton({ icon: Icon, label, onClick, pressed, disabled, shortcut, size = 'md' }: IconButtonProps) {
  return (
    <button
      type="button"
      onClick={(event) => onClick(event.currentTarget, event)}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={shortcut ? `${label} (${shortcut})` : label}
      data-toolbar-item
      className={`flex ${BOX[size]} flex-shrink-0 items-center justify-center rounded-[var(--radius-tree)] disabled:opacity-40 ${focusRing} ${
        pressed ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'
      }`}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}

/** A thin vertical rule between groups of buttons. */
export function Divider() {
  return <span aria-hidden="true" className="mx-1.5 h-5 w-px flex-shrink-0 bg-[var(--line-2)]" />;
}

/** The small solid triangle after a dropdown's icon or label. */
export function Caret() {
  return (
    <svg aria-hidden="true" viewBox="0 0 8 5" className="h-[5px] w-2 flex-shrink-0 fill-current">
      <path d="M0 0h8L4 5z" />
    </svg>
  );
}

/** A color chip; the current one has a ring. `shown` is the color to draw (the dark-mode look in dark mode). */
export function Chip({ shown, label, selected, onClick }: { shown: string; label: string; selected: boolean; onClick: () => void }) {
  const clear = shown === 'transparent';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={selected}
      title={label}
      data-toolbar-item
      className={`relative h-6 w-6 flex-shrink-0 rounded-full border border-[var(--line-2)] ${focusRing} ${selected ? 'ring-2 ring-[var(--coral)] ring-offset-2 ring-offset-[var(--paper)]' : ''}`}
      style={clear ? undefined : { background: shown }}
    >
      {clear ? <span aria-hidden="true" className="absolute inset-0 m-auto h-px w-4 -rotate-45 bg-[var(--ink-3)]" /> : null}
    </button>
  );
}

interface MenuButtonProps {
  /** What the button shows (a swatch, a letter, an icon). */
  face: ReactNode;
  label: string;
  /** The choices, given a function that closes the menu. */
  children: (close: () => void) => ReactNode;
  size?: 'md' | 'lg';
}

/** A button with a caret that opens a small panel of choices below or above it. */
export function MenuButton({ face, label, children, size = 'md' }: MenuButtonProps) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        title={label}
        data-toolbar-item
        onClick={(event) => setAnchor(anchor ? null : anchorOf(event.currentTarget))}
        className={`flex ${size === 'lg' ? 'h-11 min-w-11' : 'h-8'} flex-shrink-0 items-center justify-center gap-1 rounded-[var(--radius-tree)] px-1.5 text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] ${focusRing}`}
      >
        {face}
        <Caret />
      </button>
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label={label} className="!min-w-[140px] p-2">
          {children(() => setAnchor(null))}
        </FloatingPanel>
      ) : null}
    </>
  );
}

interface MenuTriggerProps {
  label: string;
  /** What the button shows: an icon, a value, or both. */
  face: ReactNode;
  entries: readonly MenuEntry[];
  /** Called after an entry ran and the menu closed (the toolbar gives focus back to the canvas). */
  onChosen?: () => void;
  size?: 'md' | 'lg';
  pressed?: boolean;
}

/** A button with a caret that opens a menu of actions or options. */
export function MenuTrigger({ label, face, entries, onChosen, size = 'md', pressed }: MenuTriggerProps) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        title={label}
        data-toolbar-item
        onClick={(event) => setAnchor(anchor ? null : anchorOf(event.currentTarget))}
        className={`flex ${size === 'lg' ? 'h-11 min-w-11' : 'h-8'} flex-shrink-0 items-center justify-center gap-1 rounded-[var(--radius-tree)] px-1.5 ${focusRing} ${
          pressed ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'
        }`}
      >
        {face}
        <Caret />
      </button>
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label={label} role="menu" className="!min-w-[180px]">
          <MenuList
            entries={entries}
            onDone={() => {
              setAnchor(null);
              onChosen?.();
            }}
          />
        </FloatingPanel>
      ) : null}
    </>
  );
}
