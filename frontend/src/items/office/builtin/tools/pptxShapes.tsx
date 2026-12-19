/**
 * @file pptxShapes.tsx
 * @description The slide editor's shapes as a menu: the engine's shape presets drawn as their outlines (Frameer's shape line icons) in a grid, the armed one pressed, and a caption naming it ("Rounded rectangle · drag on the slide to draw it"). Also the hook that reads one slide command's state.
 * Used by: PptxTools, PptxShapePill.
 */
import { SHAPE_PRESETS, type PptxCommandState, type PptxZOrderMove } from '@betteroffice/pptx-react';
import type { LineName } from '@frameer/icons/LineIcon';
import { MOD, type MenuEntry } from './menuKit';
import { IconGrid, MenuCaption } from './panels';
import { useCommandState } from './useCommandState';
import type { PptxStore, PptxCommand } from '../boContract';

/** A slide command's state, re-read when it changes. */
export function usePptx<K extends PptxCommand>(store: PptxStore | null, id: K): PptxCommandState<K> | null {
  return useCommandState(store, (s) => s.getState(id), null);
}

/** Names and drawings for the engine's presets (it gives translation keys only). */
const SHAPES: Record<string, { label: string; icon: LineName }> = {
  rect: { label: 'Rectangle', icon: 'shaperect' },
  roundRect: { label: 'Rounded rectangle', icon: 'shaperoundrect' },
  ellipse: { label: 'Ellipse', icon: 'shapeellipse' },
  triangle: { label: 'Triangle', icon: 'shapetriangle' },
  rtTriangle: { label: 'Right triangle', icon: 'shaperighttriangle' },
  diamond: { label: 'Diamond', icon: 'shapediamond' },
  parallelogram: { label: 'Parallelogram', icon: 'shapeparallelogram' },
  trapezoid: { label: 'Trapezoid', icon: 'shapetrapezoid' },
  pentagon: { label: 'Pentagon', icon: 'shapepentagon' },
  hexagon: { label: 'Hexagon', icon: 'shapehexagon' },
  octagon: { label: 'Octagon', icon: 'shapeoctagon' },
  star5: { label: '5-point star', icon: 'shapestar' },
  rightArrow: { label: 'Right arrow', icon: 'shapearrowright' },
  leftArrow: { label: 'Left arrow', icon: 'shapearrowleft' },
  upArrow: { label: 'Up arrow', icon: 'shapearrowup' },
  downArrow: { label: 'Down arrow', icon: 'shapearrowdown' },
  chevron: { label: 'Chevron', icon: 'shapechevron' },
};

export function shapeEntries(store: PptxStore | null, tool: string | null): MenuEntry[] {
  const armed = tool?.startsWith('shape:') ? tool.slice('shape:'.length) : null;
  const items = SHAPE_PRESETS.map((preset) => {
    const shape = SHAPES[preset.geometry] ?? { label: preset.geometry, icon: 'shapes' as LineName };
    return { id: preset.geometry, label: shape.label, icon: shape.icon, pressed: preset.geometry === armed, run: () => void store?.execute('tool', { value: `shape:${preset.geometry}` }) };
  });
  const armedName = armed ? (SHAPES[armed]?.label ?? armed) : null;
  return [
    { id: 'shape-grid', heading: 'Shapes', node: (close) => <IconGrid label="Shapes" items={items} cols={6} close={close} size={22} /> },
    { id: 'shape-caption', node: () => <MenuCaption>{armedName ? `${armedName} · drag on the slide to draw it` : 'Choose a shape, then drag on the slide to draw it'}</MenuCaption> },
  ];
}

/** Arrange: the z-order moves, with their icons and keys (the shape pill and the object's menu). */
export const ORDER: ReadonlyArray<{ value: PptxZOrderMove; label: string; icon: LineName; keys: string }> = [
  { value: 'front', label: 'Bring to front', icon: 'toup', keys: `${MOD} ⇧ ]` },
  { value: 'forward', label: 'Bring forward', icon: 'arrowup', keys: `${MOD} ]` },
  { value: 'backward', label: 'Send backward', icon: 'arrowdown', keys: `${MOD} [` },
  { value: 'back', label: 'Send to back', icon: 'todown', keys: `${MOD} ⇧ [` },
];
