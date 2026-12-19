/**
 * @file palette.tsx
 * @description The one colour picker of every colour tool (text, highlight, fill, border, cell fill): Automatic or No colour where the command can clear, the theme colours with their lighter and darker steps, the standard colours, the colours picked lately, and a hex field with Custom… (the system picker). The current colour has the coral ring.
 * Used by: ColorTool (parts.tsx), the borders menus and the pills.
 */
import { useRef, useState } from 'react';
import { LineIcon } from '@frameer/icons/LineIcon';
import { MenuHeading, MenuRule } from './menu';
import { FOCUS_RING, ROW } from './menuKit';
import { parseHex, recentColours, rememberColour, STANDARD, standardName, swatchName, THEME_ROWS } from './paletteData';

export interface ColorPaletteProps {
  label: string;
  /** The current colour as `#RRGGBB`, when known. */
  value: string | null;
  onPick: (hex: string) => void;
  /** "Automatic": the document's own colour. */
  onAuto?: () => void;
  /** "No colour" (no fill, no highlight, no border). */
  onNone?: () => void;
  noneLabel?: string;
}

function Swatch({ hex, name, current, small, onPick }: { hex: string; name: string; current: boolean; small?: boolean; onPick: (hex: string) => void }) {
  return (
    <button
      type="button"
      data-menu-item=""
      aria-label={name}
      title={`${name} ${hex}`}
      aria-pressed={current}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(hex)}
      className={`w-5 rounded-[6px] shadow-[inset_0_0_0_1px_var(--line-2)] aria-pressed:ring-2 aria-pressed:ring-[var(--coral)] aria-pressed:ring-offset-2 aria-pressed:ring-offset-[var(--paper)] ${small ? 'h-3.5' : 'h-5'} ${FOCUS_RING}`}
      style={{ background: hex }}
    />
  );
}

export function ColorPalette({ label, value, onPick, onAuto, onNone, noneLabel = 'No colour' }: ColorPaletteProps) {
  const [recent] = useState(recentColours);
  const [text, setText] = useState(value?.replace('#', '') ?? '');
  const system = useRef<HTMLInputElement>(null);
  const current = value?.toUpperCase() ?? null;
  const pick = (hex: string) => {
    rememberColour(hex);
    onPick(hex);
  };
  const typed = parseHex(text);
  return (
    <div className="flex flex-col">
      {onAuto ? (
        <button type="button" data-menu-item="" onMouseDown={(event) => event.preventDefault()} onClick={onAuto} className={`${ROW} text-[var(--ink)]`}>
          <span aria-hidden="true" className="h-4 w-4 rounded-full shadow-[inset_0_0_0_1px_var(--line-2)]" style={{ background: 'conic-gradient(var(--ink) 0 50%, var(--paper) 0)' }} />
          <span className="flex-1">Automatic</span>
        </button>
      ) : null}
      {onNone ? (
        <button type="button" data-menu-item="" onMouseDown={(event) => event.preventDefault()} onClick={onNone} className={`${ROW} text-[var(--ink)]`}>
          <LineIcon name="nofill" size={18} inherit className="text-[var(--ink-2)]" />
          <span className="flex-1">{noneLabel}</span>
        </button>
      ) : null}
      {onAuto || onNone ? <MenuRule /> : null}
      <MenuHeading>Theme colours</MenuHeading>
      <div role="group" aria-label={`${label}: theme colours`} data-menu-grid="" data-cols={10} className="grid grid-cols-10 gap-x-1.5 gap-y-[5px] px-2 pb-1">
        {THEME_ROWS.map((row, r) => row.map((hex, c) => <Swatch key={`${r}-${c}`} hex={hex} name={swatchName(r, c)} small={r > 0} current={hex === current} onPick={pick} />))}
      </div>
      <MenuHeading>Standard colours</MenuHeading>
      <div role="group" aria-label={`${label}: standard colours`} data-menu-grid="" data-cols={10} className="grid grid-cols-10 gap-1.5 px-2 pb-1">
        {STANDARD.map((hex, i) => <Swatch key={hex} hex={hex} name={standardName(i)} current={hex === current} onPick={pick} />)}
      </div>
      {recent.length > 0 ? (
        <>
          <MenuHeading>Recent</MenuHeading>
          <div role="group" aria-label={`${label}: recent colours`} data-menu-grid="" data-cols={10} className="grid grid-cols-10 gap-1.5 px-2 pb-2">
            {recent.map((hex) => <Swatch key={hex} hex={hex} name={`Recent ${hex}`} current={hex === current} onPick={pick} />)}
          </div>
        </>
      ) : null}
      <MenuRule />
      <form
        className="flex items-center gap-1.5 px-1 pb-0.5 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (typed) pick(typed);
        }}
      >
        <label className="flex h-[34px] min-w-0 flex-1 items-center gap-2 rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] px-2.5 focus-within:ring-2 focus-within:ring-[var(--focus-ring)]">
          <span aria-hidden="true" className="h-4 w-4 flex-none rounded-[5px] shadow-[inset_0_0_0_1px_var(--line-2)]" style={{ background: typed ?? 'transparent' }} />
          <span className="sr-only">Hex colour</span>
          <input data-menu-item="" value={text} onChange={(event) => setText(event.target.value)} placeholder="C24F3B" className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]" />
        </label>
        <button type="submit" data-menu-item="" disabled={!typed} className={`h-[34px] rounded-full px-3 text-[13px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] disabled:opacity-40 ${FOCUS_RING}`}>
          Apply
        </button>
        <button type="button" data-menu-item="" onClick={() => system.current?.click()} className={`h-[34px] rounded-full border border-[var(--line-2)] px-3 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] ${FOCUS_RING}`}>
          Custom…
        </button>
        {/* The system picker reports every step of a drag as input; its change event is the colour chosen. */}
        <input
          ref={(element) => {
            system.current = element;
            if (!element) return undefined;
            const chosen = () => pick(element.value.toUpperCase());
            element.addEventListener('change', chosen);
            return () => element.removeEventListener('change', chosen);
          }}
          type="color"
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          defaultValue={current ?? '#C24F3B'}
        />
      </form>
    </div>
  );
}
