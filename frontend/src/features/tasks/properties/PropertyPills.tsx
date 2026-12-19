/**
 * @file PropertyPills.tsx
 * @description The task panel's properties as two rows: every property that is set is a solid pill with its icon and value (click to change it, Backspace to clear it), and every unset one is a dashed "Add due date", "Add time", "Add tag" ... chip in a fixed order. A chip opens its own picker straight away; once the property is set it turns into a pill in the row above.
 *
 * Used by: TaskProperties (the detail pane, the side panel and the task sheet).
 */
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';

/** One property of a task, ready to draw as a row or a pill. */
export interface FieldSpec {
  key: string;
  icon: ReactNode;
  label: string;
  /** What the property is set to; undefined means it is empty. */
  value?: ReactNode;
  /** The picker. Gets a function that closes it. */
  content: (close: () => void) => ReactNode;
  panelLabel: string;
  disabled?: boolean;
  /** Why the property cannot be set. */
  title?: string;
  /** What the dashed chip says when the property is unset ("Add due date"); defaults to "Add" and the lower-cased label. */
  addLabel?: string;
  /** Backspace on the pill clears the property. Leave out for one that is always set (the list). */
  clear?: () => void;
}

/**
 * The button is the box; the pill is drawn inside it. On touch the box is a real 44 px high (the pill still 30 px to the eye,
 * the 14 px between rows is the box's own margin); with a mouse the box is the pill.
 */
const BOX = 'group/pill inline-flex max-w-full items-center outline-none disabled:cursor-not-allowed [@media(pointer:coarse)]:h-11';
const SET =
  'inline-flex h-[30px] max-w-full items-center gap-1.5 rounded-full border border-[var(--line-2)] bg-[var(--paper)] pl-2 pr-[11px] text-[13px] font-medium text-[var(--ink)] group-hover/pill:bg-[var(--hover)] group-focus-visible/pill:ring-2 group-focus-visible/pill:ring-[var(--coral-line)] group-aria-expanded/pill:border-[var(--coral-line)] group-aria-expanded/pill:bg-[var(--coral-soft)]';
const ADD =
  'inline-flex h-[30px] items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-[var(--line-2)] pl-2 pr-[11px] text-[13px] text-[var(--ink-2)] group-hover/pill:border-[var(--ink-3)] group-hover/pill:bg-[var(--paper)] group-hover/pill:text-[var(--ink)] group-focus-visible/pill:ring-2 group-focus-visible/pill:ring-[var(--coral-line)] group-disabled/pill:opacity-50 group-aria-expanded/pill:border-solid group-aria-expanded/pill:border-[var(--coral-line)] group-aria-expanded/pill:bg-[var(--coral-soft)] group-aria-expanded/pill:text-[var(--coral-ink)]';

/** Anchor the panel to the drawn pill, not the taller touch box. */
const pillOf = (button: HTMLElement) => (button.firstElementChild instanceof HTMLElement ? button.firstElementChild : button);

/** The fixed order of the pills and of the chips: where, when, how important, how long, what for, how often, then the rest. */
const ORDER = ['list', 'due', 'priority', 'time', 'duration', 'tags', 'repeat', 'section', 'assignee'];
const rank = (key: string) => (ORDER.includes(key) ? ORDER.indexOf(key) : ORDER.length);

function Glyph({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center text-current [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">
      {children}
    </span>
  );
}

export function PropertyPills({ fields: given }: { fields: readonly FieldSpec[] }) {
  const fields = [...given].sort((a, b) => rank(a.key) - rank(b.key));
  const [active, setActive] = useState<{ key: string; anchor: PanelAnchor } | null>(null);
  const set = fields.filter((field) => field.value !== undefined);
  const empty = fields.filter((field) => field.value === undefined);
  const open = fields.find((field) => field.key === active?.key);

  const onPillKeyDown = (event: KeyboardEvent, field: FieldSpec) => {
    if (!field.clear || (event.key !== 'Backspace' && event.key !== 'Delete')) return;
    event.preventDefault();
    field.clear();
  };

  return (
    <div className="flex flex-col gap-2 [@media(pointer:coarse)]:gap-0" data-testid="task-pills">
      {set.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 [@media(pointer:coarse)]:gap-y-0">
          {set.map((field) => (
            <button
              key={field.key}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={active?.key === field.key}
              onClick={(event) => setActive({ key: field.key, anchor: anchorOf(pillOf(event.currentTarget)) })}
              onKeyDown={(event) => onPillKeyDown(event, field)}
              className={BOX}
            >
              <span className={SET}>
                <span className="text-[var(--ink-2)]">
                  <Glyph>{field.icon}</Glyph>
                </span>
                <span className="sr-only">{field.label}: </span>
                <span className="min-w-0 truncate">{field.value}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {empty.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 [@media(pointer:coarse)]:gap-y-0" data-testid="task-add-chips">
          {empty.map((field) => (
            <button
              key={field.key}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={active?.key === field.key}
              disabled={field.disabled ?? false}
              title={field.title}
              onClick={(event) => setActive({ key: field.key, anchor: anchorOf(pillOf(event.currentTarget)) })}
              className={BOX}
            >
              <span className={ADD}>
                <Glyph>{field.icon}</Glyph>
                {field.addLabel ?? `Add ${field.label.toLowerCase()}`}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {open && active ? (
        <FloatingPanel anchor={active.anchor} onClose={() => setActive(null)} label={open.panelLabel} className="max-h-[420px] overflow-y-auto">
          {open.content(() => setActive(null))}
        </FloatingPanel>
      ) : null}
    </div>
  );
}
