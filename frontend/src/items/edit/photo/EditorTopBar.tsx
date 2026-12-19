/**
 * @file EditorTopBar.tsx
 * @description The slim bar that takes the place of Quick Look's header while a photo is edited. Desktop: Cancel, the name and what Done does; undo and redo; compare (hold to see the original, Split, Side by side); the shortcut list (?), Revert to original and Done. Phone: Cancel, undo, redo, hold to compare and Done. Cancel with unsaved changes asks first, in place. Every button says what it does and its key in a tooltip.
 * Used by: the photo editor.
 */
import type { ReactNode } from 'react';
import { Check, Columns2, Eye, History, Keyboard, Redo2, SquareSplitHorizontal, Undo2, X } from '@/items/icons/lucide';
import { FOCUS } from './focus';
import type { CompareMode } from './PhotoStage';

interface EditorTopBarProps {
  phone: boolean;
  name: string;
  edited: boolean;
  mode: CompareMode;
  onMode: (mode: CompareMode) => void;
  /** The compare views wait while a tool on the photo (crop, heal, masks) is open. */
  compareOff: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  holding: boolean;
  onHold: (on: boolean) => void;
  onCancel: () => void;
  confirming: boolean;
  onKeepEditing: () => void;
  onDiscard: () => void;
  canRevert: boolean;
  onRevert: () => void;
  canSave: boolean;
  saving: number | null;
  onDone: () => void;
  onHelp: () => void;
}

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const PILL = `flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-40 ${FOCUS}`;
const PRIMARY = `flex h-9 items-center gap-1.5 rounded-full bg-[var(--coral-strong)] px-4 text-[13px] font-semibold text-white hover:brightness-110 disabled:opacity-50 ${FOCUS}`;
const ICON = `flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink)] hover:bg-[var(--hover)] disabled:text-[var(--ink-3)] disabled:hover:bg-transparent ${FOCUS}`;
const TOGGLE_ON = '!bg-[var(--coral-soft)] !text-[var(--coral-ink)]';

/** A button that shows the original while it is held (pointer, Space or Enter). */
function HoldButton({ holding, onHold, className, children }: { holding: boolean; onHold: (on: boolean) => void; className: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label="Hold to compare with the original"
      title="Hold to see the original (\)"
      aria-pressed={holding}
      className={`${className} ${holding ? TOGGLE_ON : ''}`}
      onPointerDown={() => onHold(true)}
      onPointerUp={() => onHold(false)}
      onPointerLeave={() => onHold(false)}
      onPointerCancel={() => onHold(false)}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && onHold(true)}
      onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && onHold(false)}
      onBlur={() => onHold(false)}
    >
      {children}
    </button>
  );
}

export function EditorTopBar(p: EditorTopBarProps) {
  const done = p.saving !== null ? `Saving… ${Math.round(p.saving * 100)}%` : 'Done';
  const confirm = p.confirming ? (
    <div role="alertdialog" aria-label="Discard your changes?" className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
      <span>Discard your changes?</span>
      <button type="button" className={`${PILL} border border-[var(--line-2)]`} onClick={p.onKeepEditing} autoFocus>
        Keep editing
      </button>
      <button type="button" className={PRIMARY} onClick={p.onDiscard}>
        Discard
      </button>
    </div>
  ) : null;
  const history = (
    <>
      <button type="button" aria-label="Undo" title={`Undo (${MOD}Z)`} className={ICON} disabled={!p.canUndo} onClick={p.onUndo}>
        <Undo2 className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
      <button type="button" aria-label="Redo" title={`Redo (⇧${MOD}Z)`} className={ICON} disabled={!p.canRedo} onClick={p.onRedo}>
        <Redo2 className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
    </>
  );
  const doneButton = (
    <button type="button" className={`${PRIMARY} min-w-[7.5rem] justify-center`} disabled={!p.canSave || p.saving !== null} onClick={p.onDone} title="Save as a new version">
      <Check className="h-4 w-4" aria-hidden="true" />
      {done}
    </button>
  );

  if (p.phone) {
    return (
      <header className="flex h-14 flex-none items-center justify-between gap-1 px-2 pt-[env(safe-area-inset-top)] text-[var(--ink)]">
        {confirm ?? (
          <>
            <button type="button" className={`${PILL} h-11`} onClick={p.onCancel}>
              Cancel
            </button>
            <div className="flex">
              {history}
              <HoldButton holding={p.holding} onHold={p.onHold} className={`${ICON} h-11 w-11`}>
                <Eye className="h-[18px] w-[18px]" aria-hidden="true" />
              </HoldButton>
            </div>
            {doneButton}
          </>
        )}
      </header>
    );
  }

  const modeButton = (mode: CompareMode, label: string, key: string, Glyph: typeof Columns2) => (
    <button
      type="button"
      aria-pressed={p.mode === mode}
      title={p.compareOff ? `${label}: close Crop, Heal or Masks first` : `${label} (${key})`}
      disabled={p.compareOff}
      onClick={() => p.onMode(p.mode === mode ? 'edited' : mode)}
      className={`${PILL} px-3 ${p.mode === mode && !p.compareOff ? TOGGLE_ON : ''}`}
    >
      <Glyph className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <header className="grid h-14 w-full flex-none grid-cols-[1fr_auto_1fr] items-center gap-3 px-3 text-[var(--ink)]">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" className={PILL} onClick={p.onCancel} title="Leave without saving (Esc)">
          <X className="h-4 w-4" aria-hidden="true" />
          Cancel
        </button>
        <div className="flex min-w-0 flex-col">
          <h1 className="m-0 truncate text-[14px] font-semibold leading-[18px]">{p.name}</h1>
          <span className="truncate text-[12px] leading-4 text-[var(--ink-2)]">{p.edited ? 'Edited · Done saves a new version' : 'Done saves a new version; the original stays in history'}</span>
        </div>
      </div>
      <div className="flex items-center gap-1" role="toolbar" aria-label="Undo and compare">
        {history}
        <span aria-hidden="true" className="mx-1.5 h-5 w-px bg-[var(--line-2)]" />
        <HoldButton holding={p.holding} onHold={p.onHold} className={PILL}>
          <Eye className="h-4 w-4" aria-hidden="true" />
          Original
        </HoldButton>
        {modeButton('split', 'Split', 'S', SquareSplitHorizontal)}
        {modeButton('side', 'Side by side', 'Y', Columns2)}
      </div>
      <div className="flex min-w-0 items-center justify-end gap-1.5">
        {confirm ?? (
          <>
            <button type="button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" className={ICON} onClick={p.onHelp}>
              <Keyboard className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
            {p.canRevert ? (
              <button type="button" className={PILL} onClick={p.onRevert} disabled={p.saving !== null} title="Add the original back as the newest version">
                <History className="h-4 w-4" aria-hidden="true" />
                Revert to original
              </button>
            ) : null}
            {doneButton}
          </>
        )}
      </div>
    </header>
  );
}
