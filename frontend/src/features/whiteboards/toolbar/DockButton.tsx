/**
 * @file DockButton.tsx
 * @description The button of the desktop tool dock and the drawing on it: a 40 px square, coral-soft with a coral icon while its tool is current, with the tool's key in the tooltip. A tool with a Drift line drawing shows that (it moves on hover); the others show their Lucide drawing through the chrome icon module.
 * Used by: ToolDock, ToolFlyout.
 */
import type { ReactNode } from 'react';
import { LineIcon } from '@frameer/icons/LineIcon';
import { focusRing } from './styles';
import type { ToolDef } from './toolModel';

/** The icon of a tool at toolbar size. */
export function ToolFace({ def, size = 20 }: { def: ToolDef; size?: number }) {
  if (def.line) return <LineIcon name={def.line} size={size} inherit />;
  return <def.icon className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />;
}

interface DockButtonProps {
  face: ReactNode;
  label: string;
  /** The key Excalidraw (or the dock) listens for; shown in the tooltip. */
  shortcut?: string;
  pressed: boolean;
  onClick: (event: { detail: number; currentTarget: HTMLButtonElement }) => void;
  /** Set on a button that opens a flyout: whether the flyout is open. */
  expanded?: boolean;
  /** Marks a button that opens a flyout, with a small corner triangle. */
  group?: boolean;
}

export function DockButton({ face, label, shortcut, pressed, onClick, expanded, group }: DockButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      aria-haspopup={group ? 'menu' : undefined}
      aria-expanded={group ? expanded === true : undefined}
      title={shortcut ? `${label} (${shortcut})` : label}
      data-toolbar-item
      onClick={onClick}
      className={`relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[var(--radius-tab)] ${focusRing} ${
        pressed ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : `text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] ${expanded ? 'bg-[var(--hover)] text-[var(--ink)]' : ''}`
      }`}
    >
      {face}
      {group ? (
        <svg aria-hidden="true" viewBox="0 0 4 4" className="absolute right-1 bottom-1 h-1 w-1 fill-current opacity-60">
          <path d="M4 0v4H0z" />
        </svg>
      ) : null}
    </button>
  );
}
