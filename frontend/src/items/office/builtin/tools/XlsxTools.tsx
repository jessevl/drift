/**
 * @file XlsxTools.tsx
 * @description The spreadsheet editor's tool row, on Drift's surfaces and bound to the editor's command store, in the design's order: undo, redo and paint format; currency, percent, decimals and the number format (each with an example); font (each in its own face) and size; bold, italic, strikethrough and text colour; fill colour (with No fill), borders (presets, line styles, colour) and merge; horizontal and vertical alignment and wrapping as icon tiles; sort, fill down and fill right (Drift's data plugin). When the stage is narrow, the data tools and the less used formatting leave first, into More tools, whose own entries follow: find and replace, zoom, print, sort Z to A and export as a picture. The formula bar and the sheet tabs stay in the editor, where they work on the grid.
 * Loaded with the spreadsheet pane, never in the entry chunk.
 * Used by: XlsxPane.
 */
import { useMemo } from 'react';
import type { LineName } from '@frameer/icons/LineIcon';
import type { BorderPreset, HorizontalAlignment, NumberFormat, TextWrapping, VerticalAlignment, XlsxCommandArgs, XlsxCommandState, XlsxPluginCommandId } from '@betteroffice/xlsx-react';
import { borderEntries, paletteEntry, sizeList, zoomEntries } from './commonEntries';
import { FontPanel } from './FontPanel';
import { MOD, type MenuEntry } from './menuKit';
import { Segmented, type SegmentChoice } from './panels';
import { ColorTool, SizeStepper, ToolButton, ToolMenu, ToolPopover } from './parts';
import { separator, type ToolItem } from './toolItem';
import { ToolRow } from './ToolRow';
import { useCommandState } from './useCommandState';
import { NO_FILL, SELECT_ALL } from './xlsxToolsPlugin';
import type { XlsxStore, XlsxCommand } from '../boContract';

type Store = XlsxStore;
type State = { enabled: boolean; active?: boolean | 'mixed' } | null;

/** Drift's data plugin's commands (sort, fill). */
const DATA = (local: string) => `plugin:drift-data/${local}` as XlsxPluginCommandId;

const BORDERS: ReadonlyArray<{ value: BorderPreset; label: string; icon: LineName }> = [
  { value: 'all', label: 'All borders', icon: 'borderall' },
  { value: 'inner', label: 'Inner borders', icon: 'borderinner' },
  { value: 'horizontal', label: 'Horizontal borders', icon: 'borderh' },
  { value: 'vertical', label: 'Vertical borders', icon: 'borderv' },
  { value: 'outer', label: 'Outer borders', icon: 'borderouter' },
  { value: 'left', label: 'Left border', icon: 'borderleft' },
  { value: 'top', label: 'Top border', icon: 'bordertop' },
  { value: 'right', label: 'Right border', icon: 'borderright' },
  { value: 'bottom', label: 'Bottom border', icon: 'borderbottom' },
  { value: 'none', label: 'Clear borders', icon: 'borderclear' },
];
const H_ALIGN: ReadonlyArray<{ value: HorizontalAlignment; label: string; icon: LineName }> = [
  { value: 'left', label: 'Left', icon: 'alignleft' },
  { value: 'center', label: 'Centre', icon: 'aligncenter' },
  { value: 'right', label: 'Right', icon: 'alignright' },
];
const V_ALIGN: ReadonlyArray<{ value: VerticalAlignment; label: string; icon: LineName }> = [
  { value: 'top', label: 'Top', icon: 'valigntop' },
  { value: 'middle', label: 'Middle', icon: 'valignmiddle' },
  { value: 'bottom', label: 'Bottom', icon: 'valignbottom' },
];
const WRAP: ReadonlyArray<{ value: TextWrapping; label: string; icon: LineName }> = [
  { value: 'overflow', label: 'Overflow', icon: 'overflow' },
  { value: 'wrap', label: 'Wrap', icon: 'wrap' },
  { value: 'clip', label: 'Clip', icon: 'clip' },
];
/** The number formats in the design's order, with what each makes of 1000.12. */
const FORMATS: ReadonlyArray<{ value: NumberFormat; label: string; example?: string; divider?: boolean }> = [
  { value: 'automatic', label: 'Automatic' },
  { value: 'plainText', label: 'Plain text' },
  { value: 'number', label: 'Number', example: '1,000.12', divider: true },
  { value: 'percent', label: 'Percent', example: '10.12%' },
  { value: 'scientific', label: 'Scientific', example: '1.01E+03' },
  { value: 'currency', label: 'Currency', example: '€ 1,000.12' },
  { value: 'date', label: 'Date', example: '26-9-2026', divider: true },
  { value: 'time', label: 'Time', example: '15:59:00' },
  { value: 'custom', label: 'Custom number format', divider: true },
];
const SIZES = [6, 7, 8, 9, 10, 11, 12, 14, 18, 24, 36] as const;

function useXlsx<K extends XlsxCommand>(store: Store | null, id: K): XlsxCommandState<K> | null {
  return useCommandState(store, (s) => s.getState(id), null);
}

function usePlugin(store: Store | null, id: XlsxPluginCommandId): State {
  return useCommandState(store, (s) => s.getState(id), null);
}

export function XlsxTools({ store, refocus }: { store: Store | null; refocus: () => void }) {
  const undo = useXlsx(store, 'undo');
  const redo = useXlsx(store, 'redo');
  const paint = useXlsx(store, 'paintFormat');
  const format = useXlsx(store, 'numberFormat');
  const decimals = useXlsx(store, 'decimalPlaces');
  const font = useXlsx(store, 'fontFamily');
  const size = useXlsx(store, 'fontSize');
  const bold = useXlsx(store, 'bold');
  const italic = useXlsx(store, 'italic');
  const strike = useXlsx(store, 'strikethrough');
  const textColor = useXlsx(store, 'textColor');
  const fill = useXlsx(store, 'fillColor');
  const borders = useXlsx(store, 'borderPreset');
  const borderStyle = useXlsx(store, 'borderStyle');
  const borderColor = useXlsx(store, 'borderColor');
  const merge = useXlsx(store, 'merge');
  const hAlign = useXlsx(store, 'horizontalAlignment');
  const vAlign = useXlsx(store, 'verticalAlignment');
  const wrap = useXlsx(store, 'textWrapping');
  const zoom = useXlsx(store, 'zoom');
  const sortUp = usePlugin(store, DATA('sortAscending'));
  const sortDown = usePlugin(store, DATA('sortDescending'));
  const fillDown = usePlugin(store, DATA('fillDown'));
  const fillRight = usePlugin(store, DATA('fillRight'));
  const noFill = usePlugin(store, NO_FILL);
  const selectAll = usePlugin(store, SELECT_ALL);

  const items = useMemo<ToolItem[]>(() => {
    const exec = <K extends XlsxCommand>(id: K, args: XlsxCommandArgs[K]) => () => void store?.execute(id, args);
    const plugin = (id: XlsxPluginCommandId) => () => void store?.execute(id, null);
    const off = (state: State) => !(state?.enabled ?? false);
    const on = (state: State) => state?.active === true;
    const button = (id: string, icon: LineName, label: string, state: State, run: () => void, opts: { keys?: string; pressed?: boolean; glyph?: string; drop?: number; drift?: boolean } = {}): ToolItem => ({
      id,
      drop: opts.drop,
      node: <ToolButton icon={icon} glyph={opts.glyph} label={label} keys={opts.keys} disabled={off(state)} pressed={opts.pressed} onRun={run} />,
      more: [{ id, label, line: icon, hint: opts.keys, drift: opts.drift, disabled: off(state), checked: opts.pressed, onClick: run }],
    });
    const menu = (id: string, label: string, icon: LineName, state: State, entries: () => MenuEntry[], panelClass: string, drop?: number): ToolItem => ({
      id,
      drop,
      node: <ToolMenu label={label} icon={icon} disabled={off(state)} panelClass={panelClass} entries={entries} />,
      more: [{ id, label, line: icon, disabled: off(state), children: entries() }],
    });
    /** A popover of icon tiles (alignment, wrapping). */
    const tiles = <V extends string>(id: string, label: string, list: ReadonlyArray<{ value: V; label: string; icon: LineName }>, current: V | null | undefined, fallback: LineName, state: State, pick: (value: V) => void, drop?: number): ToolItem => {
      const choices = (): SegmentChoice[] => list.map((entry) => ({ id: entry.value, label: entry.label, icon: entry.icon, pressed: entry.value === current, run: () => pick(entry.value) }));
      const icon = list.find((entry) => entry.value === current)?.icon ?? fallback;
      return {
        id,
        drop,
        node: (
          <ToolPopover label={label} icon={icon} disabled={off(state)} panelClass="w-[244px]">
            {(close) => <Segmented label={label} items={choices()} close={close} />}
          </ToolPopover>
        ),
        more: [{ id, label, line: icon, disabled: off(state), children: list.map((entry) => ({ id: `${id}-${entry.value}`, label: entry.label, line: entry.icon, checked: entry.value === current, onClick: () => pick(entry.value) })) }],
      };
    };

    const pickText = (color: string) => void store?.execute('textColor', { color: color.toLowerCase() });
    const pickFill = (color: string) => void store?.execute('fillColor', { color: color.toLowerCase() });
    const kind = format?.value?.kind ?? null;
    const formats = (): MenuEntry[] =>
      FORMATS.map((entry) => ({ id: `format-${entry.value}`, label: entry.label, example: entry.example, divider: entry.divider, checked: kind === entry.value, disabled: off(format), onClick: exec('numberFormat', { value: entry.value }) }));
    const fonts = (font?.options ?? []).map((option) => ({ family: option.args.family }));
    const pickFont = (family: string) => void store?.execute('fontFamily', { family });
    const sizes = () => sizeList(SIZES, size?.value ?? null, (points) => void store?.execute('fontSize', { points }), off(size));
    const borderMenu = () =>
      borderEntries({
        presets: BORDERS.map((entry) => ({ id: entry.value, label: entry.label, icon: entry.icon, pressed: entry.value === borders?.value, run: exec('borderPreset', { value: entry.value }) })),
        style: borderStyle?.value ?? null,
        onStyle: (value) => void store?.execute('borderStyle', { value }),
        color: borderColor?.value ?? null,
        onColor: (color) => void store?.execute('borderColor', { color: color.toLowerCase() }),
      });
    const mergeItems = (): MenuEntry[] => [
      { id: 'all', label: 'Merge all', line: 'mergecells', disabled: !(store?.getState('merge', { value: 'all' }).enabled ?? false), onClick: exec('merge', { value: 'all' }) },
      { id: 'horizontal', label: 'Merge horizontally', line: 'mergecells', disabled: !(store?.getState('merge', { value: 'horizontal' }).enabled ?? false), onClick: exec('merge', { value: 'horizontal' }) },
      { id: 'vertical', label: 'Merge vertically', line: 'mergecells', disabled: !(store?.getState('merge', { value: 'vertical' }).enabled ?? false), onClick: exec('merge', { value: 'vertical' }) },
      { id: 'unmerge', label: 'Unmerge', line: 'splitcells', divider: true, disabled: !(store?.getState('merge', { value: 'unmerge' }).enabled ?? false), onClick: exec('merge', { value: 'unmerge' }) },
    ];
    return [
      button('undo', 'undo', 'Undo', undo, exec('undo', null), { keys: `${MOD} Z` }),
      button('redo', 'redo', 'Redo', redo, exec('redo', null), { keys: `${MOD} Y` }),
      button('paint', 'brush', 'Paint format', paint, exec('paintFormat', null), { pressed: on(paint), drop: 8 }),
      separator('s1'),
      button('currency', 'hash', 'Currency', format, exec('numberFormat', { value: 'currency' }), { glyph: '€', pressed: kind === 'currency' }),
      button('percent', 'hash', 'Percent', format, exec('numberFormat', { value: 'percent' }), { glyph: '%', pressed: kind === 'percent' }),
      button('decless', 'decimalless', 'Fewer decimals', decimals, exec('decimalPlaces', { direction: 'decrease' }), { drop: 7 }),
      button('decmore', 'decimalmore', 'More decimals', decimals, exec('decimalPlaces', { direction: 'increase' }), { drop: 7 }),
      menu('format', 'Number format', 'hash', format, formats, 'w-[300px]'),
      separator('s2'),
      {
        id: 'font',
        node: (
          <ToolPopover label="Font" text={font?.value ?? 'Font'} width={92} disabled={off(font)} role="dialog" panelClass="w-[264px] max-h-[min(560px,70vh)] overflow-y-auto">
            {(close) => <FontPanel fonts={fonts} current={font?.value ?? null} onPick={pickFont} close={close} />}
          </ToolPopover>
        ),
        more: [{ id: 'font', label: 'Font', line: 'text', disabled: off(font), children: [{ id: 'font-panel', node: (close) => <FontPanel fonts={fonts} current={font?.value ?? null} onPick={pickFont} close={close} /> }] }],
      },
      { id: 'size', node: <SizeStepper value={size?.value ?? null} onStep={(direction) => void store?.execute('fontSizeStep', { direction })} sizes={sizes} disabled={off(size)} />, more: [{ id: 'size', label: 'Font size', line: 'text', disabled: off(size), children: sizes() }] },
      separator('s3'),
      button('bold', 'bold', 'Bold', bold, exec('bold', null), { keys: `${MOD} B`, pressed: on(bold) }),
      button('italic', 'italic', 'Italic', italic, exec('italic', null), { keys: `${MOD} I`, pressed: on(italic) }),
      button('strike', 'strike', 'Strikethrough', strike, exec('strikethrough', null), { keys: `${MOD} 5`, pressed: on(strike) }),
      {
        id: 'textcolor',
        node: <ColorTool icon="textcolor" label="Text colour" color={textColor?.value ?? null} disabled={off(textColor)} onPick={pickText} />,
        more: [paletteEntry('textcolor', 'Text colour', 'textcolor', textColor?.value ?? null, pickText, { disabled: off(textColor) })],
      },
      separator('s4'),
      {
        id: 'fill',
        node: <ColorTool icon="droplets" label="Fill colour" color={fill?.value ?? null} disabled={off(fill)} noneLabel="No fill" onNone={off(noFill) ? undefined : plugin(NO_FILL)} onPick={pickFill} />,
        more: [paletteEntry('fill', 'Fill colour', 'droplets', fill?.value ?? null, pickFill, { disabled: off(fill), noneLabel: 'No fill', onNone: off(noFill) ? undefined : plugin(NO_FILL) })],
      },
      menu('borders', 'Borders', 'borderall', borders, borderMenu, 'w-[280px]'),
      menu('merge', 'Merge cells', 'mergecells', merge, mergeItems, 'w-[240px]', 6),
      separator('s5'),
      tiles('halign', 'Horizontal alignment', H_ALIGN, hAlign?.value, 'alignleft', hAlign, (value) => void store?.execute('horizontalAlignment', { value })),
      tiles('valign', 'Vertical alignment', V_ALIGN, vAlign?.value, 'valignbottom', vAlign, (value) => void store?.execute('verticalAlignment', { value }), 5),
      tiles('wrap', 'Text wrapping', WRAP, wrap?.value, 'overflow', wrap, (value) => void store?.execute('textWrapping', { value }), 4),
      separator('s6'),
      button('sortup', 'sort', 'Sort A to Z', sortUp, plugin(DATA('sortAscending')), { drop: 3, drift: true }),
      button('filldown', 'todown', 'Fill down', fillDown, plugin(DATA('fillDown')), { keys: `${MOD} D`, drop: 2, drift: true }),
      button('fillright', 'arrowright', 'Fill right', fillRight, plugin(DATA('fillRight')), { keys: `${MOD} R`, drop: 1, drift: true }),
    ];
  }, [store, undo, redo, paint, format, decimals, font, size, bold, italic, strike, textColor, fill, noFill, borders, borderStyle, borderColor, merge, hAlign, vAlign, wrap, sortUp, fillDown, fillRight]);

  const more = useMemo<MenuEntry[]>(
    () => [
      { id: 'find', label: 'Find and replace', line: 'search', hint: `${MOD} H`, onClick: () => void store?.execute('findReplace', null) },
      { id: 'zoom', label: 'Zoom', line: 'zoomin', children: zoomEntries(zoom?.value ?? 1, (scale) => typeof scale === 'number' && void store?.execute('zoom', { scale })) },
      { id: 'print', label: 'Print', line: 'print', hint: `${MOD} P`, onClick: () => void store?.execute('print', null) },
      { id: 'sortdown', label: 'Sort Z to A', line: 'sort', drift: true, divider: true, disabled: !(sortDown?.enabled ?? false), onClick: () => void store?.execute(DATA('sortDescending'), null) },
      { id: 'selectall', label: 'Select all', line: 'select', hint: `${MOD} A`, disabled: !(selectAll?.enabled ?? false), onClick: () => void store?.execute(SELECT_ALL, null) },
      { id: 'png', label: 'Export selection as PNG', line: 'download', divider: true, onClick: () => void store?.execute('exportPng', null) },
    ],
    [store, zoom, sortDown, selectAll],
  );

  return <ToolRow label="Formatting" items={items} refocus={refocus} more={more} />;
}
