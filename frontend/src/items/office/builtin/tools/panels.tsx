/**
 * @file panels.tsx
 * @description The drawn parts of the editors' tool menus, the ones a plain row cannot show: the grid of border presets, a border style or width drawn as a line, a colour dot, the segmented tiles of alignment and wrapping, a slider popover (a shape's adjustment), the grid of shapes drawn as their outlines, and the slide layouts drawn as small slides. Each is a block of a menu (MenuEntry `node`) or a popover's whole content; the arrow keys reach every control (menuKit's `onMenuKeys`).
 * Used by: the format tool rows (DocxTools, XlsxTools, PptxTools) and the pills.
 */
import { useState, type ReactNode } from 'react';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { GridButton, MenuGrid } from './menu';
import { FOCUS_RING } from './menuKit';

export interface GridChoice {
  id: string;
  label: string;
  icon: LineName;
  pressed?: boolean;
  run: () => void;
}

/** A grid of icon choices (border presets, shapes); choosing one closes the menu. */
export function IconGrid({ label, items, cols, close, size = 18, height = 'h-10' }: { label: string; items: GridChoice[]; cols: number; close: () => void; size?: number; height?: string }) {
  return (
    <MenuGrid label={label} cols={cols}>
      {items.map((item) => (
        <GridButton
          key={item.id}
          label={item.label}
          pressed={item.pressed}
          className={height}
          onClick={() => {
            item.run();
            close();
          }}
        >
          <LineIcon name={item.icon} size={size} inherit />
        </GridButton>
      ))}
    </MenuGrid>
  );
}

export type LineStyle = 'solid' | 'dashed' | 'dotted' | 'double';

/** A border style drawn as a line, in the ink colour. */
export function LineSample({ style }: { style: LineStyle }) {
  return <span aria-hidden="true" className="block w-[70px] border-[var(--ink)]" style={{ borderTopStyle: style, borderTopWidth: style === 'double' ? 3 : 2 }} />;
}

/** A line width drawn at its weight (a pt list). */
export function WidthSample({ points }: { points: number }) {
  return <span aria-hidden="true" className="block w-[30px] flex-none rounded-[1px] bg-[var(--ink)]" style={{ height: Math.max(1, Math.round(points * 1.3)) }} />;
}

/** A round dot of a colour (the border colour's row icon). */
export function ColorDot({ color }: { color: string | null }) {
  return <span aria-hidden="true" className="block h-4 w-4 rounded-full shadow-[inset_0_0_0_1px_var(--line-2)]" style={{ background: color ?? 'var(--ink)' }} />;
}

export interface SegmentChoice {
  id: string;
  label: string;
  icon: LineName;
  pressed: boolean;
  run: () => void;
}

/** Icon-and-label tiles side by side (Left, Centre, Right): one press chooses and closes. */
export function Segmented({ label, items, close }: { label: string; items: SegmentChoice[]; close: () => void }) {
  return (
    <MenuGrid label={label} cols={items.length} className="p-0">
      {items.map((item) => (
        <GridButton
          key={item.id}
          label={item.label}
          pressed={item.pressed}
          className="h-12 flex-col gap-[3px] text-[11px] font-medium"
          onClick={() => {
            item.run();
            close();
          }}
        >
          <LineIcon name={item.icon} size={18} inherit />
          <span aria-hidden="true">{item.label}</span>
        </GridButton>
      ))}
    </MenuGrid>
  );
}

/** A labelled slider with its value; the value is applied as the slider moves (one undo step per release in the editors). */
export function SliderPanel({ label, value, onChange, format }: { label: string; value: number; onChange: (value: number) => void; format: (value: number) => string }) {
  const [shown, setShown] = useState(value);
  return (
    <div className="flex flex-col gap-3 p-2">
      <div className="flex justify-between text-[13px] text-[var(--ink)]">
        <span>{label}</span>
        <span className="tabular-nums text-[var(--ink-2)]">{format(shown)}</span>
      </div>
      <input
        type="range"
        data-menu-item=""
        aria-label={label}
        min={0}
        max={100}
        step={1}
        value={Math.round(shown * 100)}
        onChange={(event) => setShown(Number(event.target.value) / 100)}
        onPointerUp={() => onChange(shown)}
        onKeyUp={() => onChange(shown)}
        className={`h-[18px] w-full cursor-pointer accent-[var(--coral)] ${FOCUS_RING}`}
      />
    </div>
  );
}

export interface LayoutChoice {
  id: string;
  label: string;
  current?: boolean;
  run: () => void;
}

type LayoutKind = 'title' | 'content' | 'section' | 'two' | 'only' | 'blank';

/** The kind of drawing a layout gets, from its name (the engine gives names, not geometry). */
function kindOf(name: string): LayoutKind {
  const n = name.toLowerCase();
  if (n.includes('blank') || n.includes('leeg')) return 'blank';
  if (n.includes('title only')) return 'only';
  if (n.includes('section')) return 'section';
  if (n.includes('two') || n.includes('comparison')) return 'two';
  if (n === 'title' || n.includes('title slide')) return 'title';
  return 'content';
}

const BAR = 'absolute rounded-[3px] bg-[var(--ink)]';
const TEXT = 'absolute h-[3px] rounded-sm bg-[var(--ink-3)]';
const BOX = 'absolute rounded-[3px] bg-[var(--paper-3)]';

/** A layout drawn as a small slide: where its title and content go. */
function LayoutThumb({ kind }: { kind: LayoutKind }): ReactNode {
  switch (kind) {
    case 'title':
      return (
        <>
          <span className={`${BAR} inset-x-3 top-[22px] h-[7px]`} />
          <span className={`${TEXT} inset-x-6 top-[34px] h-1`} />
        </>
      );
    case 'section':
      return (
        <>
          <span className={`${BAR} left-2 top-[26px] h-[7px] w-[52px]`} />
          <span className="absolute inset-x-2 top-[38px] h-px bg-[var(--ink-2)]" />
        </>
      );
    case 'two':
      return (
        <>
          <span className={`${BAR} left-2 top-2 h-[5px] w-10`} />
          <span className={`${BOX} bottom-2 left-2 top-[19px] w-[38px]`} />
          <span className={`${BOX} bottom-2 right-2 top-[19px] w-[38px]`} />
        </>
      );
    case 'only':
      return <span className={`${BAR} left-2 top-2 h-[5px] w-[46px]`} />;
    case 'blank':
      return null;
    default:
      return (
        <>
          <span className={`${BAR} left-2 top-2 h-[5px] w-10`} />
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`${TEXT} left-2`} style={{ top: 19 + 7 * i, right: 14 + 6 * (i % 2) }} />
          ))}
        </>
      );
  }
}

/** The layouts of a presentation, each drawn as a small slide under its name. */
export function LayoutGrid({ layouts, close }: { layouts: LayoutChoice[]; close: () => void }) {
  return (
    <div role="group" aria-label="Layouts" data-menu-grid="" data-cols={3} className="grid grid-cols-3 gap-x-2 gap-y-3 px-2 pb-2.5 pt-1.5">
      {layouts.map((layout) => (
        <button
          key={layout.id}
          type="button"
          data-menu-item=""
          aria-label={`New slide: ${layout.label}`}
          aria-current={layout.current || undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            layout.run();
            close();
          }}
          className={`group flex min-w-0 flex-col items-center gap-[5px] rounded-[var(--radius-glyph)] p-0.5 ${FOCUS_RING}`}
        >
          <span
            className={`relative block h-[54px] w-[96px] overflow-hidden rounded-[6px] bg-[var(--paper)] group-hover:shadow-[0_0_0_2px_var(--line-2)] ${layout.current ? 'shadow-[0_0_0_2px_var(--coral)]' : 'shadow-[0_0_0_1px_var(--line-2)]'}`}
          >
            <LayoutThumb kind={kindOf(layout.label)} />
          </span>
          <span className={`max-w-full truncate text-[11px] ${layout.current ? 'text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`}>{layout.label}</span>
        </button>
      ))}
    </div>
  );
}

/** A quiet caption under a grid ("Rounded rectangle · drag on the slide to draw it"). */
export function MenuCaption({ children }: { children: ReactNode }) {
  return <p className="m-0 px-2 pb-1.5 text-[12px] text-[var(--ink-2)]">{children}</p>;
}
