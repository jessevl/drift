/**
 * @file parts.tsx
 * @description The pieces of the document editors' tool row, on Drift's own button and menu surfaces: an icon button (pressed while its command is on), a popover tool (an icon with a chevron, a bordered dropdown naming the value, or an icon over a bar of its colour) whose panel is a tool menu, a picker or a small dialog on Drift's floating surface, the font size stepper, a separator, and the colour tool. A press never takes the focus from the document (mouse down is kept from moving it), and a panel hands it back to the document when it closes, so typing goes on where it was.
 * Used by: the format tool rows (DocxTools, XlsxTools, PptxTools) and the pills.
 */
import { useRef, useState, type ReactNode } from 'react';
import { FloatingSurface } from '@frameer/components';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { MenuList } from './menu';
import { FOCUS_RING, focusFirst, onMenuKeys, type MenuEntry } from './menuKit';
import { ColorPalette } from './palette';
import { useToolRow } from './toolRowContext';

/** Drift's icon button (the bar's), pressed: the active fill. */
const ICON_BUTTON = `relative flex h-9 w-9 flex-none items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:pointer-events-none disabled:opacity-40 ${FOCUS_RING}`;
const PRESSED = 'bg-[var(--active)] text-[var(--ink)]';
/** Drift's bordered dropdown button (the listing's Columns and Sort). */
const DROPDOWN = `flex h-9 flex-none items-center gap-1.5 rounded-[var(--radius-tab)] border border-[var(--line-2)] px-2.5 text-[13px] font-medium text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:pointer-events-none disabled:opacity-40 ${FOCUS_RING}`;
/** The pill's buttons (the selection pill's). */
const PILL_BUTTON = `flex h-9 flex-none items-center justify-center gap-0.5 rounded-full text-[var(--ink)] outline-none hover:bg-[var(--hover)] disabled:opacity-45 aria-pressed:bg-[var(--paper-3)] aria-pressed:shadow-[inset_0_0_0_1px_var(--line-2)] ${FOCUS_RING}`;
/** The floating panel of a menu or picker (the item menu's surface). */
const PANEL = 'rounded-[var(--radius-track)] p-1.5';

/** Keeps a press from moving the focus out of the document. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

/** The quiet chevron of a dropdown. */
function Chevron() {
  return <LineIcon name="chevrondown" size={14} inherit className="flex-none text-[var(--ink-3)]" />;
}

/** "Bold (Ctrl B)": the label and, where there is one, the shortcut, as the button's tooltip. */
const titleOf = (label: string, keys?: string) => (keys ? `${label} (${keys})` : label);

export interface ToolButtonProps {
  icon: LineName;
  label: string;
  keys?: string;
  onRun: () => void;
  pressed?: boolean;
  disabled?: boolean;
  /** A sign drawn in place of the icon (€, %, .0), where it says more than a drawing would. */
  glyph?: string;
  /** Drawn in the selection pill's style (round), not the tool row's. */
  pill?: boolean;
  testId?: string;
}

/** An icon button for one command. */
export function ToolButton({ icon, label, keys, onRun, pressed, disabled, glyph, pill, testId }: ToolButtonProps) {
  const row = useToolRow();
  return (
    <button
      type="button"
      aria-label={label}
      title={titleOf(label, keys)}
      aria-pressed={pressed === undefined ? undefined : pressed}
      disabled={disabled}
      data-testid={testId}
      onMouseDown={keepFocus}
      onClick={() => {
        onRun();
        row.refocus();
      }}
      className={pill ? `${PILL_BUTTON} w-9` : `${ICON_BUTTON} ${pressed ? PRESSED : ''} ${glyph && glyph.length > 1 ? 'w-auto px-2' : ''}`}
    >
      {glyph ? (
        <span aria-hidden="true" className="text-[13px] font-semibold leading-none tracking-[-0.01em]">
          {glyph}
        </span>
      ) : (
        <LineIcon name={icon} size={18} inherit />
      )}
    </button>
  );
}

export interface ToolPopoverProps {
  label: string;
  /** An icon button with a small chevron; with `text` too, the icon leads the bordered button. */
  icon?: LineName;
  /** A bordered button naming the current value. */
  text?: ReactNode;
  /** A bar of this colour under the icon (a colour tool). */
  swatch?: string | null;
  /** The labelled button's width, so the row does not jump as the value changes. */
  width?: number;
  disabled?: boolean;
  keys?: string;
  /** `menu` for a list of choices, `dialog` for a picker or a form. */
  role?: 'menu' | 'dialog';
  /** The panel's width class. */
  panelClass?: string;
  /** Drawn in the selection pill's style. */
  pill?: boolean;
  /** No chevron (More tools). */
  bare?: boolean;
  /** Drawn pressed while closed too (a shape armed for drawing). */
  pressed?: boolean;
  testId?: string;
  /** The panel's content; `close` closes it and gives the focus back to the document. */
  children: (close: () => void) => ReactNode;
}

/** A tool whose panel floats under it: a menu, a picker or a small dialog. */
export function ToolPopover({ label, icon, text, swatch, width, disabled, keys, role = 'menu', panelClass = 'w-[264px]', pill, bare, pressed, testId, children }: ToolPopoverProps) {
  const row = useToolRow();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const open = anchor !== null;
  const lit = open || pressed === true;
  const close = () => {
    setAnchor(null);
    row.refocus();
  };
  const labelled = text !== undefined;
  const iconNode = icon ? (
    swatch !== undefined ? (
      <span className="flex flex-col items-center gap-px">
        <LineIcon name={icon} size={17} inherit />
        <span aria-hidden="true" className="h-[3px] w-[15px] rounded-sm shadow-[inset_0_0_0_0.5px_var(--line-2)]" style={{ background: swatch ?? 'var(--ink-2)' }} />
      </span>
    ) : (
      <LineIcon name={icon} size={labelled ? 16 : 18} inherit className="flex-none" />
    )
  ) : null;
  const buttonClass = bare
    ? `${pill ? `${PILL_BUTTON} w-9` : ICON_BUTTON} ${lit && !pill ? PRESSED : ''}`
    : pill
      ? `${PILL_BUTTON} pl-[9px] pr-1.5`
      : labelled
        ? `${DROPDOWN} ${lit ? PRESSED : ''}`
        : `${ICON_BUTTON} w-auto gap-0.5 pl-2 pr-1.5 ${lit ? PRESSED : ''}`;
  return (
    <>
      <button
        type="button"
        aria-label={labelled ? undefined : label}
        title={titleOf(label, keys)}
        aria-haspopup={role}
        aria-expanded={open}
        aria-pressed={pill && (bare || pressed !== undefined) ? lit : undefined}
        disabled={disabled}
        data-testid={testId}
        onMouseDown={keepFocus}
        onClick={(event) => setAnchor(open ? null : event.currentTarget)}
        className={buttonClass}
        style={labelled && width ? { width } : undefined}
      >
        {iconNode}
        {labelled ? (
          <>
            <span className="sr-only">{label}: </span>
            <span className="min-w-0 flex-1 truncate text-left">{text}</span>
          </>
        ) : null}
        {bare ? null : <Chevron />}
      </button>
      {anchor ? (
        <FloatingSurface anchor={anchor} onClose={close} label={label} role={role} returnFocus={anchor} className={`${PANEL} ${panelClass}`} onKeyDown={onMenuKeys}>
          <div
            ref={(element) => {
              // Focus the checked choice, else the first, once the panel is drawn.
              if (element && panel.current !== element) requestAnimationFrame(() => focusFirst(element));
              panel.current = element;
            }}
            className="contents"
          >
            {children(close)}
          </div>
        </FloatingSurface>
      ) : null}
    </>
  );
}

export interface ToolMenuProps extends Omit<ToolPopoverProps, 'children'> {
  entries: () => MenuEntry[];
}

/** A dropdown whose panel is a tool menu. */
export function ToolMenu({ entries, ...props }: ToolMenuProps) {
  return <ToolPopover {...props}>{(close) => <MenuList entries={entries()} close={close} />}</ToolPopover>;
}

/** A thin rule between groups. */
export function ToolSeparator() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px flex-none bg-[var(--line-2)]" />;
}

export interface SizeStepperProps {
  value: number | null;
  onStep: (direction: 'decrease' | 'increase') => void;
  /** The list of sizes. */
  sizes: () => MenuEntry[];
  disabled?: boolean;
}

/** The font size: smaller, the size (its list), larger. */
export function SizeStepper({ value, onStep, sizes, disabled }: SizeStepperProps) {
  const row = useToolRow();
  const shown = value === null ? '' : Number.isInteger(value) ? String(value) : value.toFixed(1);
  const step = (direction: 'decrease' | 'increase') => () => {
    onStep(direction);
    row.refocus();
  };
  return (
    <span className="flex flex-none items-center" role="group" aria-label="Font size">
      <button type="button" aria-label="Decrease font size" title="Decrease font size" disabled={disabled} onMouseDown={keepFocus} onClick={step('decrease')} className={`${ICON_BUTTON} w-[26px]`}>
        <LineIcon name="minus" size={15} inherit />
      </button>
      <ToolMenu label="Font size" text={<span className="block text-center tabular-nums text-[var(--ink)]">{shown}</span>} width={58} panelClass="w-[150px]" entries={sizes} disabled={disabled} />
      <button type="button" aria-label="Increase font size" title="Increase font size" disabled={disabled} onMouseDown={keepFocus} onClick={step('increase')} className={`${ICON_BUTTON} w-[26px]`}>
        <LineIcon name="plus" size={15} inherit />
      </button>
    </span>
  );
}

export interface ColorToolProps {
  icon: LineName;
  label: string;
  /** The colour shown under the icon: the current one. */
  color: string | null;
  onPick: (color: string) => void;
  /** Clears to the document's own colour. */
  onAuto?: () => void;
  /** Removes the colour (no fill, no highlight). */
  onNone?: () => void;
  noneLabel?: string;
  disabled?: boolean;
  pill?: boolean;
}

/** A colour tool: the icon over a bar of the colour, and the colour picker. */
export function ColorTool({ icon, label, color, onPick, onAuto, onNone, noneLabel, disabled, pill }: ColorToolProps) {
  return (
    <ToolPopover label={label} icon={icon} swatch={color} disabled={disabled} role="dialog" panelClass="w-[284px]" pill={pill}>
      {(close) => (
        <ColorPalette
          label={label}
          value={color}
          noneLabel={noneLabel}
          onPick={(hex) => {
            onPick(hex);
            close();
          }}
          onAuto={
            onAuto &&
            (() => {
              onAuto();
              close();
            })
          }
          onNone={
            onNone &&
            (() => {
              onNone();
              close();
            })
          }
        />
      )}
    </ToolPopover>
  );
}
