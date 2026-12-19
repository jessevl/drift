/**
 * @file PptxTools.tsx
 * @description The slide editor's tool row, on Drift's surfaces and bound to the editor's command store, in the design's order: undo and redo; New slide (new, duplicate, and the presentation's layouts drawn as small slides); text box, shape (the shapes drawn as their outlines) and picture; font (each in its own face) and size; bold, italic, underline, strikethrough and text colour; alignment; zoom. More tools holds export as a picture and the Speaker notes and Slide pane switches. A selected shape's tools are its pill (PptxShapePill); Present is the docked bar's button (PresentButton).
 * Loaded with the slide pane, never in the entry chunk.
 * Used by: PptxPane.
 */
import { useMemo } from 'react';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import type { PptxCommandArgs } from '@betteroffice/pptx-react';
import { sizeList, zoomEntries } from './commonEntries';
import { FontPanel } from './FontPanel';
import { MOD, type MenuEntry } from './menuKit';
import { LayoutGrid } from './panels';
import { ColorTool, SizeStepper, ToolButton, ToolMenu, ToolPopover } from './parts';
import { shapeEntries, usePptx } from './pptxShapes';
import { separator, type ToolItem } from './toolItem';
import { ToolRow } from './ToolRow';
import type { PptxStore, PptxCommand } from '../boContract';

type Store = PptxStore;
type State = { enabled: boolean; active?: boolean | 'mixed' } | null;

const ALIGN = [
  { value: 'l', label: 'Left', icon: 'alignleft', key: 'L' },
  { value: 'ctr', label: 'Centre', icon: 'aligncenter', key: 'E' },
  { value: 'r', label: 'Right', icon: 'alignright', key: 'R' },
  { value: 'just', label: 'Justify', icon: 'justify', key: 'J' },
] as const satisfies ReadonlyArray<{ value: PptxCommandArgs['alignment']['value']; label: string; icon: LineName; key: string }>;
const SIZES = [10, 12, 14, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 72, 96] as const;

interface PptxToolsProps {
  store: Store | null;
  refocus: () => void;
  /** More tools' Speaker notes switch (PptxPane holds it). */
  notes: boolean;
  onNotes: () => void;
  /** More tools' Slide pane switch: Drift's section pane, which lists the slides; left out on a phone. */
  slidePane?: { shown: boolean; toggle: () => void };
}

export function PptxTools({ store, refocus, notes, onNotes, slidePane }: PptxToolsProps) {
  const undo = usePptx(store, 'undo');
  const redo = usePptx(store, 'redo');
  const insertSlide = usePptx(store, 'insertSlide');
  const duplicate = usePptx(store, 'duplicateSlide');
  const tool = usePptx(store, 'tool');
  const image = usePptx(store, 'insertImage');
  const font = usePptx(store, 'fontFamily');
  const size = usePptx(store, 'fontSize');
  const bold = usePptx(store, 'bold');
  const italic = usePptx(store, 'italic');
  const underline = usePptx(store, 'underline');
  const strike = usePptx(store, 'strikethrough');
  const textColor = usePptx(store, 'textColor');
  const align = usePptx(store, 'alignment');
  const zoom = usePptx(store, 'zoom');
  const exportPng = usePptx(store, 'exportPng');

  const items = useMemo<ToolItem[]>(() => {
    const exec = <K extends PptxCommand>(id: K, args: PptxCommandArgs[K]) => () => void store?.execute(id, args);
    const off = (state: State) => !(state?.enabled ?? false);
    const on = (state: State) => state?.active === true;
    const button = (id: string, icon: LineName, label: string, state: State, run: () => void, keys?: string, pressed?: boolean, drop?: number): ToolItem => ({
      id,
      drop,
      node: <ToolButton icon={icon} label={label} keys={keys} disabled={off(state)} pressed={pressed} onRun={run} />,
      more: [{ id, label, line: icon, hint: keys, disabled: off(state), checked: pressed, onClick: run }],
    });
    const newSlide = (): MenuEntry[] => {
      const layouts = (insertSlide?.options ?? []).map((option, index) => ({ id: `layout-${index}`, label: option.label, current: option.state.active === true, run: exec('insertSlide', option.args) }));
      return [
        { id: 'new', label: 'New slide', line: 'addpage', hint: `${MOD} M`, disabled: off(insertSlide), onClick: exec('insertSlide', {}) },
        { id: 'duplicate', label: 'Duplicate this slide', line: 'copy', hint: `${MOD} D`, disabled: off(duplicate), onClick: exec('duplicateSlide', null) },
        ...(layouts.length > 0 ? [{ id: 'layouts', heading: 'Layouts in this presentation', divider: true, node: (close: () => void) => <LayoutGrid layouts={layouts} close={close} /> }] : []),
      ];
    };
    const shapes = () => shapeEntries(store, tool?.value ?? null);
    const fonts = (font?.options ?? []).map((option) => ({ family: option.args.family }));
    const pickFont = (family: string) => void store?.execute('fontFamily', { family });
    const sizes = () => sizeList(SIZES, size?.value ?? null, (points) => void store?.execute('fontSize', { points }), off(size));
    const alignItems = (): MenuEntry[] => ALIGN.map((entry) => ({ id: entry.value, label: entry.label, line: entry.icon, hint: `${MOD} ${entry.key}`, checked: entry.value === (align?.value ?? 'l'), disabled: off(align), onClick: exec('alignment', { value: entry.value }) }));
    const alignIcon = ALIGN.find((entry) => entry.value === align?.value)?.icon ?? 'alignleft';
    const zoomItems = () => zoomEntries(zoom?.value ?? 'fit', (scale) => void store?.execute('zoom', { scale }), { fit: true });
    const zoomText = typeof zoom?.value === 'number' ? `${Math.round(zoom.value * 100)}%` : 'Fit';
    const armed = typeof tool?.value === 'string' && tool.value.startsWith('shape:');
    return [
      button('undo', 'undo', 'Undo', undo, exec('undo', null), `${MOD} Z`),
      button('redo', 'redo', 'Redo', redo, exec('redo', null), `${MOD} Y`),
      separator('s1'),
      {
        id: 'newslide',
        node: <ToolMenu label="New slide" icon="addpage" disabled={off(insertSlide)} panelClass="w-[340px]" entries={newSlide} />,
        more: [{ id: 'newslide', label: 'New slide', line: 'addpage', disabled: off(insertSlide), children: newSlide() }],
      },
      separator('s2'),
      button('textbox', 'text', 'Text box', tool, exec('tool', { value: tool?.value === 'textBox' ? 'select' : 'textBox' }), undefined, tool?.value === 'textBox'),
      {
        id: 'shape',
        node: <ToolMenu label="Shape" icon="shapes" disabled={off(tool)} panelClass="w-[296px]" entries={shapes} pressed={armed} />,
        more: [{ id: 'shape', label: 'Shape', line: 'shapes', disabled: off(tool), children: shapes() }],
      },
      button('picture', 'cover', 'Picture', image, exec('insertImage', null), undefined, undefined, 1),
      separator('s3'),
      {
        id: 'font',
        node: (
          <ToolPopover label="Font" text={font?.value ?? 'Font'} width={98} disabled={off(font)} role="dialog" panelClass="w-[264px] max-h-[min(560px,70vh)] overflow-y-auto">
            {(close) => <FontPanel fonts={fonts} current={font?.value ?? null} onPick={pickFont} close={close} />}
          </ToolPopover>
        ),
        more: [{ id: 'font', label: 'Font', line: 'text', disabled: off(font), children: [{ id: 'font-panel', node: (close) => <FontPanel fonts={fonts} current={font?.value ?? null} onPick={pickFont} close={close} /> }] }],
      },
      { id: 'size', node: <SizeStepper value={size?.value ?? null} onStep={(direction) => void store?.execute('fontSizeStep', { direction })} sizes={sizes} disabled={off(size)} />, more: [{ id: 'size', label: 'Font size', line: 'text', disabled: off(size), children: sizes() }] },
      separator('s4'),
      button('bold', 'bold', 'Bold', bold, exec('bold', null), `${MOD} B`, on(bold)),
      button('italic', 'italic', 'Italic', italic, exec('italic', null), `${MOD} I`, on(italic)),
      button('underline', 'underline', 'Underline', underline, exec('underline', null), `${MOD} U`, on(underline), 3),
      button('strike', 'strike', 'Strikethrough', strike, exec('strikethrough', null), undefined, on(strike), 2),
      { id: 'textcolor', node: <ColorTool icon="textcolor" label="Text colour" color={textColor?.value ?? null} disabled={off(textColor)} onPick={(color) => void store?.execute('textColor', { color: color.toLowerCase() })} />, more: [] },
      separator('s5'),
      { id: 'align', node: <ToolMenu label="Align" icon={alignIcon} disabled={off(align)} panelClass="w-[238px]" entries={alignItems} />, more: [{ id: 'align', label: 'Align', line: alignIcon, disabled: off(align), children: alignItems() }] },
      separator('s6'),
      { id: 'zoom', node: <ToolMenu label="Zoom" text={zoomText} width={76} disabled={off(zoom)} panelClass="w-[210px]" entries={zoomItems} />, more: [{ id: 'zoom', label: 'Zoom', line: 'zoomin', disabled: off(zoom), children: zoomItems() }] },
    ];
  }, [store, undo, redo, insertSlide, duplicate, tool, image, font, size, bold, italic, underline, strike, textColor, align, zoom]);

  const more = useMemo<MenuEntry[]>(
    () => [
      { id: 'png', label: 'Export slide as PNG', line: 'download', disabled: !(exportPng?.enabled ?? false), onClick: () => void store?.execute('exportPng', null) },
      { id: 'notes', label: 'Speaker notes', line: 'note', divider: true, checked: notes, toggle: true, onClick: onNotes },
      ...(slidePane ? [{ id: 'pane', label: 'Slide pane', line: 'panel' as const, checked: slidePane.shown, toggle: true, onClick: slidePane.toggle }] : []),
    ],
    [store, exportPng, notes, onNotes, slidePane],
  );

  return <ToolRow label="Formatting" items={items} refocus={refocus} more={more} />;
}

/** Present, in the docked bar: the slideshow from the current slide. */
export function PresentButton({ store }: { store: Store | null }) {
  const state = usePptx(store, 'slideshow');
  return (
    <button
      type="button"
      disabled={!(state?.enabled ?? false)}
      onClick={() => void store?.execute('slideshow', null)}
      data-testid="pptx-present"
      title="Present (F5)"
      className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--line-2)] px-3.5 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-40"
    >
      <LineIcon name="play" size={16} inherit />
      Present
    </button>
  );
}
