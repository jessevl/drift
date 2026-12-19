/**
 * @file PptxShapePill.tsx
 * @description The pill of a selected shape on a slide: fill colour (or none), border colour (or none) and border width drawn as lines, the shape's adjustment (a rounded rectangle's corner radius, an arrow's head) as a slider, Arrange (front, forward, backward, back) and More (cut, copy, paste, delete). It shows while a shape is selected.
 * Used by: PptxPane.
 */
import { MOD, type MenuEntry } from './menuKit';
import { ObjectPill, PillRule } from './ObjectPill';
import { SliderPanel, WidthSample } from './panels';
import { ColorTool, ToolMenu, ToolPopover } from './parts';
import { ORDER, usePptx } from './pptxShapes';
import type { PptxStore } from '../boContract';

const WIDTHS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6] as const;

export function PptxShapePill({ store, refocus }: { store: PptxStore | null; refocus: () => void }) {
  const fill = usePptx(store, 'shapeFill');
  const stroke = usePptx(store, 'shapeStrokeColor');
  const width = usePptx(store, 'shapeStrokeWidth');
  const adjust = usePptx(store, 'shapeAdjustment');
  const order = usePptx(store, 'zOrder');
  const del = usePptx(store, 'deleteObject');
  if (!fill?.enabled) return null;
  const run = (fn: () => void) => () => fn();
  const widths = (): MenuEntry[] => [
    { id: 'none', label: 'No border', line: 'nofill', checked: width?.value === null && stroke?.value === null, onClick: run(() => void store?.execute('shapeStrokeWidth', { points: null })) },
    ...WIDTHS.map((points, index) => ({ id: `w-${points}`, label: `${points} pt`, icon: <WidthSample points={points} />, divider: index === 0, checked: width?.value === points, onClick: run(() => void store?.execute('shapeStrokeWidth', { points })) })),
  ];
  const arrange = (): MenuEntry[] => ORDER.map((entry) => ({ id: entry.value, label: entry.label, line: entry.icon, hint: entry.keys, disabled: !(store?.getState('zOrder', { value: entry.value }).enabled ?? false), onClick: () => void store?.execute('zOrder', { value: entry.value }) }));
  const more = (): MenuEntry[] => [
    { id: 'cut', label: 'Cut', line: 'cut', hint: `${MOD} X`, onClick: () => void store?.execute('cut', null) },
    { id: 'copy', label: 'Copy', line: 'clipboard', hint: `${MOD} C`, onClick: () => void store?.execute('copy', null) },
    { id: 'paste', label: 'Paste', line: 'paste', hint: `${MOD} V`, onClick: () => void store?.execute('paste', null) },
    { id: 'pasteplain', label: 'Paste as plain text', line: 'pasteplain', hint: `${MOD} ⇧ V`, onClick: () => void store?.execute('pasteAsPlainText', null) },
    { id: 'delete', label: 'Delete', line: 'trash', hint: 'Del', divider: true, danger: true, disabled: !del?.enabled, onClick: () => void store?.execute('deleteObject', null) },
  ];
  const adjustment = adjust?.value ?? null;
  const corner = adjustment?.name === 'adj' && adjust?.enabled;
  return (
    <ObjectPill label="Shape" refocus={refocus} testId="pptx-shape-pill">
      <ColorTool pill icon="droplets" label="Fill colour" color={fill.value ?? null} noneLabel="No fill" onNone={() => void store?.execute('shapeFill', { color: null })} onPick={(color) => void store?.execute('shapeFill', { color: color.toLowerCase() })} />
      <ColorTool pill icon="square" label="Border colour" color={stroke?.value ?? null} disabled={!stroke?.enabled} noneLabel="No border" onNone={() => void store?.execute('shapeStrokeColor', { color: null })} onPick={(color) => void store?.execute('shapeStrokeColor', { color: color.toLowerCase() })} />
      <ToolMenu pill label="Border width" icon="borderwidth" disabled={!width?.enabled} panelClass="w-[206px]" entries={widths} />
      {adjustment && adjust?.enabled ? (
        <>
          <PillRule />
          <ToolPopover pill label={corner ? 'Corner radius' : 'Shape adjustment'} icon={corner ? 'radius' : 'sliders'} role="dialog" panelClass="w-[264px]">
            {() => <SliderPanel label={corner ? 'Corner radius' : 'Shape adjustment'} value={adjustment.value} format={(value) => `${Math.round(value * 100)}%`} onChange={(value) => void store?.execute('shapeAdjustment', { name: adjustment.name, value })} />}
          </ToolPopover>
        </>
      ) : null}
      <PillRule />
      <ToolMenu pill label="Arrange" icon="toup" disabled={!order?.enabled} panelClass="w-[250px]" entries={arrange} />
      <PillRule />
      <ToolMenu pill bare label="More" icon="more" panelClass="w-[272px]" entries={more} />
    </ObjectPill>
  );
}
