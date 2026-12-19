/**
 * @file commonEntries.tsx
 * @description Tool menus the three editors share, as menu entries: zoom (in, out, fit, the levels and a custom zoom), the font sizes with a custom size, and the borders menu (a grid of presets drawn as their borders, the line styles drawn as lines, the border colour's palette and, for Word, the widths).
 * Used by: DocxTools, XlsxTools, PptxTools and the Word table pill.
 */
import type { LineName } from '@frameer/icons/LineIcon';
import { CustomNumberRow } from './menu';
import { MOD, type MenuEntry } from './menuKit';
import { ColorPalette } from './palette';
import { ColorDot, IconGrid, LineSample, WidthSample, type GridChoice, type LineStyle } from './panels';

const ZOOMS = [0.5, 0.75, 0.9, 1, 1.25, 1.5, 2];

/** The zoom menu; `now` is the scale (1 is 100%) or `fit`. */
export function zoomEntries(now: number | 'fit' | null, set: (scale: number | 'fit') => void, opts: { fit?: boolean } = {}): MenuEntry[] {
  const scale = typeof now === 'number' ? now : 1;
  const clamp = (value: number) => Math.min(5, Math.max(0.1, Math.round(value * 100) / 100));
  return [
    { id: 'zoom-in', label: 'Zoom in', line: 'zoomin', hint: `${MOD} +`, keepOpen: true, onClick: () => set(clamp(scale + 0.1)) },
    { id: 'zoom-out', label: 'Zoom out', line: 'zoomout', hint: `${MOD} −`, keepOpen: true, onClick: () => set(clamp(scale - 0.1)) },
    ...(opts.fit ? [{ id: 'zoom-fit', label: 'Fit', divider: true, checked: now === 'fit', onClick: () => set('fit') }] : []),
    ...ZOOMS.map((level, index) => ({ id: `zoom-${level}`, label: `${Math.round(level * 100)}%`, divider: index === 0 && !opts.fit, checked: typeof now === 'number' && Math.abs(level - now) < 0.005, onClick: () => set(level) })),
    {
      id: 'zoom-custom',
      divider: true,
      node: (close: () => void) => <CustomNumberRow label="Custom zoom…" field="Zoom in percent" unit="%" initial={String(Math.round(scale * 100))} min={10} max={500} onApply={(percent) => set(clamp(percent / 100))} close={close} />,
    },
  ];
}

/** Font sizes and a custom size. */
export function sizeList(sizes: readonly number[], now: number | null, set: (points: number) => void, disabled = false): MenuEntry[] {
  return [
    ...sizes.map((points) => ({ id: `size-${points}`, label: String(points), checked: points === now, disabled, onClick: () => set(points) })),
    {
      id: 'size-custom',
      divider: true,
      node: (close: () => void) => <CustomNumberRow label="Custom size…" field="Font size in points" unit="pt" initial={now === null ? '' : String(now)} min={1} max={400} onApply={set} close={close} />,
    },
  ];
}

export interface BorderPresetChoice {
  id: string;
  label: string;
  icon: LineName;
  run: () => void;
  pressed?: boolean;
}

const STYLES: ReadonlyArray<{ value: LineStyle; label: string }> = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'double', label: 'Double' },
];

export interface BorderMenu {
  presets: BorderPresetChoice[];
  style: LineStyle | null;
  onStyle: (style: LineStyle) => void;
  color: string | null;
  onColor: (hex: string) => void;
  /** Word's widths, in points, and the current one. */
  widths?: { points: number[]; now: number | null; onWidth: (points: number) => void };
}

/** The borders menu: the presets as a grid, the styles drawn as lines, the colour and (Word) the width. */
export function borderEntries(menu: BorderMenu): MenuEntry[] {
  const grid: GridChoice[] = menu.presets.map((preset) => ({ id: preset.id, label: preset.label, icon: preset.icon, pressed: preset.pressed, run: preset.run }));
  const out: MenuEntry[] = [
    { id: 'border-grid', node: (close) => <IconGrid label="Borders" items={grid} cols={5} close={close} /> },
    ...STYLES.map((style, index) => ({
      id: `border-style-${style.value}`,
      label: style.label,
      icon: <LineSample style={style.value} />,
      heading: index === 0 ? 'Style' : undefined,
      divider: index === 0,
      checked: (menu.style ?? 'solid') === style.value,
      onClick: () => menu.onStyle(style.value),
    })),
    {
      id: 'border-colour',
      label: 'Border colour',
      icon: <ColorDot color={menu.color} />,
      divider: true,
      children: [
        {
          id: 'border-palette',
          node: (close) => (
            <ColorPalette
              label="Border colour"
              value={menu.color}
              onPick={(hex) => {
                menu.onColor(hex);
                close();
              }}
            />
          ),
        },
      ],
    },
  ];
  const widths = menu.widths;
  if (widths) {
    out.push({
      id: 'border-width',
      label: 'Border width',
      line: 'borderwidth',
      example: widths.now === null ? undefined : `${widths.now} pt`,
      children: widths.points.map((points) => ({ id: `border-width-${points}`, label: `${points} pt`, icon: <WidthSample points={points} />, checked: points === widths.now, onClick: () => widths.onWidth(points) })),
    });
  }
  return out;
}

/** A colour tool as a More tools entry: a submenu holding its palette. */
export function paletteEntry(id: string, label: string, line: LineName, value: string | null, onPick: (hex: string) => void, opts: { disabled?: boolean; onAuto?: () => void; onNone?: () => void; noneLabel?: string } = {}): MenuEntry {
  const after = (close: () => void, run?: () => void) =>
    run &&
    (() => {
      run();
      close();
    });
  return {
    id,
    label,
    line,
    disabled: opts.disabled,
    children: [
      {
        id: `${id}-palette`,
        node: (close) => (
          <ColorPalette
            label={label}
            value={value}
            noneLabel={opts.noneLabel}
            onAuto={after(close, opts.onAuto)}
            onNone={after(close, opts.onNone)}
            onPick={(hex) => {
              onPick(hex);
              close();
            }}
          />
        ),
      },
    ],
  };
}
