/**
 * @file menu.tsx
 * @description The menus of the editors' tools, drawn with the rows, labels and separators of Drift's item menu (Frameer's menu classes) but able to show what a format menu needs and Frameer's menu does not: a label in its own look (a font in its face, a paragraph style in its size and weight), a line of description under a label, an example at the end of a row (1,000.12, as Carlito), a "Drift" tag, an inline submenu, and blocks of other content (a grid of borders, shapes or swatches) between the rows. The arrow keys move through every row and control in order, and through a grid by its columns; Enter and Space choose.
 * Used by: the tool pieces (parts.tsx), the pills and the format tool rows.
 */
import { useRef, useState, type ReactNode } from 'react';
import { LineIcon } from '@frameer/icons/LineIcon';
import { FOCUS_RING, ROW, type MenuEntry } from './menuKit';


const LABEL = 'px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';

export function MenuHeading({ children }: { children: ReactNode }) {
  return (
    <p role="presentation" className={LABEL}>
      {children}
    </p>
  );
}

export function MenuRule() {
  return <div role="separator" className="mx-1.5 my-[3px] h-px bg-[var(--line)]" />;
}

/** A small "Drift" tag after a label: one of Drift's own additions. */
function DriftTag() {
  return <span className="ml-1 inline-flex h-[18px] items-center rounded-[7px] border border-[var(--line-2)] px-[5px] align-middle text-[10.5px] font-normal tabular-nums text-[var(--ink-2)]">Drift</span>;
}

interface MenuListProps {
  entries: MenuEntry[];
  /** Closes the menu (after an entry ran, unless it keeps it open). */
  close: () => void;
}

/** The rows of a tool menu. */
export function MenuList({ entries, close }: MenuListProps) {
  const [open, setOpen] = useState<string | null>(null);
  const row = (entry: MenuEntry, nested: boolean): ReactNode => {
    const lead = (
      <>
        {entry.divider ? <MenuRule /> : null}
        {entry.heading ? <MenuHeading>{entry.heading}</MenuHeading> : null}
      </>
    );
    if (entry.node) {
      return (
        <div key={entry.id} className="contents">
          {lead}
          {entry.node(close)}
        </div>
      );
    }
    const sub = !!entry.children?.length;
    const expanded = open === entry.id;
    const icon = entry.icon ?? (entry.line ? <LineIcon name={entry.line} size={18} inherit /> : null);
    return (
      <div key={entry.id} className="contents">
        {lead}
        <MenuRowButton
          entry={entry}
          icon={icon}
          nested={nested}
          expanded={sub ? expanded : undefined}
          onChoose={() => {
            if (sub) return setOpen(expanded ? null : entry.id);
            entry.onClick?.();
            if (!entry.keepOpen) close();
          }}
        />
        {sub && expanded ? (
          <div role="group" aria-label={entry.label} className="ml-3 border-l border-[var(--line)]">
            {entry.children?.map((child) => row(child, true))}
          </div>
        ) : null}
      </div>
    );
  };
  return <>{entries.map((entry) => row(entry, false))}</>;
}

function MenuRowButton({ entry, icon, nested, expanded, onChoose }: { entry: MenuEntry; icon: ReactNode; nested: boolean; expanded?: boolean; onChoose: () => void }) {
  const role = entry.checked === undefined ? 'menuitem' : entry.toggle ? 'menuitemcheckbox' : 'menuitemradio';
  return (
    <button
      type="button"
      role={role}
      data-menu-item=""
      aria-checked={entry.checked}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      aria-expanded={expanded}
      aria-keyshortcuts={entry.hint}
      disabled={entry.disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onChoose}
      className={`${ROW} ${nested ? 'pl-3' : ''} ${entry.desc ? 'min-h-11' : ''} ${entry.danger ? 'text-[var(--coral-ink)]' : 'text-[var(--ink)]'}`}
    >
      <span aria-hidden="true" className="flex h-[18px] min-w-[18px] flex-shrink-0 items-center justify-center text-[var(--ink-2)] empty:hidden">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate" style={entry.labelStyle}>
        {entry.label}
        {entry.drift ? <DriftTag /> : null}
        {entry.desc ? <span className="block truncate text-xs font-normal text-[var(--ink-2)]">{entry.desc}</span> : null}
      </span>
      {entry.example ? <span className="flex-shrink-0 text-[12px] font-normal text-[var(--ink-2)]">{entry.example}</span> : null}
      {entry.hint ? (
        <span aria-hidden="true" className="flex-shrink-0 font-mono text-[10.5px] font-normal text-[var(--ink-2)]">
          {entry.hint}
        </span>
      ) : null}
      {entry.checked ? <LineIcon name="check" size={16} inherit className="flex-shrink-0 text-[var(--coral)]" /> : null}
      {expanded !== undefined ? <LineIcon name="chevronright" size={16} inherit className={`flex-shrink-0 text-[var(--ink-2)] transition-transform ${expanded ? 'rotate-90' : ''}`} /> : null}
    </button>
  );
}

/** A grid of square buttons in a menu (borders, shapes): the arrow keys move by its columns. */
export function MenuGrid({ label, cols, children, className = '' }: { label: string; cols: number; children: ReactNode; className?: string }) {
  return (
    <div role="group" aria-label={label} data-menu-grid="" data-cols={cols} className={`grid gap-0.5 p-1 ${className}`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {children}
    </div>
  );
}

export interface GridButtonProps {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}

/** One square of a menu grid: Drift's icon button, pressed when it is the current choice. */
export function GridButton({ label, onClick, pressed, disabled, children, className = 'h-10' }: GridButtonProps) {
  return (
    <button
      type="button"
      data-menu-item=""
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`flex w-full items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-40 aria-pressed:bg-[var(--active)] aria-pressed:text-[var(--ink)] ${FOCUS_RING} ${className}`}
    >
      {children}
    </button>
  );
}

/** A labelled text field of a popover, on Drift's field surface. */
export function MenuField({ label, value, onChange, placeholder, autoFocus, onEnter, mono, lead, tail, inputRef }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  onEnter?: () => void;
  mono?: boolean;
  lead?: ReactNode;
  tail?: ReactNode;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] px-3 py-1.5 text-[13px] text-[var(--ink)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)]">
      {lead}
      <span className="sr-only">{label}</span>
      <input
        ref={inputRef}
        data-menu-item=""
        value={value}
        placeholder={placeholder}
        // The popover opens with the focus in its first field, as a dialog does.
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && onEnter) {
            event.preventDefault();
            onEnter();
          }
        }}
        className={`min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--ink-3)] ${mono ? 'font-mono text-[12.5px]' : ''}`}
      />
      {tail}
    </label>
  );
}

/** A quiet caption above a field. */
export function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="text-[12px] text-[var(--ink-2)]">{children}</span>;
}

/** An on and off pill (Match case, Keep the proportions). */
export function TogglePill({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      data-menu-item=""
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`flex h-[30px] items-center gap-1.5 rounded-full border border-[var(--line-2)] px-[11px] text-[12.5px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] aria-pressed:bg-[var(--paper-3)] aria-pressed:shadow-[inset_0_0_0_1px_var(--line-2)] ${FOCUS_RING}`}
    >
      {on ? <LineIcon name="check" size={14} inherit /> : null}
      {label}
    </button>
  );
}

/** The buttons at the foot of a popover: a quiet one and the primary one. */
export function PopoverButtons({ cancel, cancelLabel = 'Cancel', cancelDisabled, ok, okLabel, okDisabled }: { cancel?: () => void; cancelLabel?: string; cancelDisabled?: boolean; ok: () => void; okLabel: string; okDisabled?: boolean }) {
  return (
    <div className="flex justify-end gap-2">
      {cancel ? (
        <button type="button" data-menu-item="" disabled={cancelDisabled} onClick={cancel} className={`flex h-[34px] items-center justify-center rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-45 ${FOCUS_RING}`}>
          {cancelLabel}
        </button>
      ) : null}
      <button
        type="button"
        data-menu-item=""
        disabled={okDisabled}
        onClick={ok}
        className={`flex h-[34px] flex-none items-center justify-center rounded-full bg-[var(--color-button-primary-bg)] px-4 text-[13.5px] font-semibold text-[var(--color-button-primary-text)] hover:bg-[var(--color-button-primary-bg-hover)] disabled:opacity-45 ${FOCUS_RING}`}
      >
        {okLabel}
      </button>
    </div>
  );
}

/** A number typed in a menu ("Custom size…", "Custom zoom…"): a field and Apply, shown in place of the row once chosen. */
export function NumberEntry({ label, unit, initial, min, max, onApply }: { label: string; unit?: string; initial: string; min: number; max: number; onApply: (value: number) => void }) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const value = Number(text.replace(',', '.'));
  const valid = Number.isFinite(value) && value >= min && value <= max;
  return (
    <div className="flex items-center gap-1.5 p-1">
      <MenuField label={label} value={text} onChange={setText} inputRef={ref} autoFocus onEnter={() => valid && onApply(value)} tail={unit ? <span className="text-[12px] text-[var(--ink-2)]">{unit}</span> : null} />
      <button type="button" data-menu-item="" disabled={!valid} onClick={() => onApply(value)} className={`h-8 rounded-full px-3 text-[13px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] disabled:opacity-40 ${FOCUS_RING}`}>
        Apply
      </button>
    </div>
  );
}

/** A "Custom size…" row that turns into a number field with Apply when chosen. */
export function CustomNumberRow({ label, field, unit, initial, min, max, onApply, close }: { label: string; field: string; unit?: string; initial: string; min: number; max: number; onApply: (value: number) => void; close: () => void }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <NumberEntry
        label={field}
        unit={unit}
        initial={initial}
        min={min}
        max={max}
        onApply={(value) => {
          onApply(value);
          close();
        }}
      />
    );
  }
  return <MenuRowButton entry={{ id: label, label, keepOpen: true }} icon={null} nested={false} onChoose={() => setEditing(true)} />;
}
