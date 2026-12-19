/**
 * @file toolModel.ts
 * @description The tools of the whiteboard toolbar as data: which Excalidraw tool each button selects, which tools share a dropdown or a flyout (shapes, arrows, draw), and the pure rules that say which button is current and which tool a dropdown shows. No React, no Excalidraw runtime.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (TOOLS)
 *
 * Used by: the desktop dock, the toolbar groups, the phone dock.
 */
import { ArrowUpRight, Circle, CornerDownRight, Crosshair, Diamond, Eraser, Frame, Hand, Image, Minus, MousePointer2, Pencil, Square, Type, type LucideIcon } from '@/items/icons/lucide';
import type { LineName } from '@frameer/icons/LineIcon';
import type { ToolType } from '@excalidraw/excalidraw/types';

/** How a new arrow is drawn; `elbow` is Excalidraw's routed arrow. */
export type ArrowType = 'sharp' | 'round' | 'elbow';

export interface ToolDef {
  /** A stable id: the Excalidraw tool type, or `elbow` for the routed arrow. */
  id: string;
  /** The Excalidraw tool this entry selects. */
  tool: ToolType;
  label: string;
  /** The key Excalidraw listens for, shown in the tooltip. */
  key?: string;
  icon: LucideIcon;
  /** The Drift line drawing the desktop dock shows for the tool, when it has one. */
  line?: LineName;
  /** For the arrow entries: the arrow type the entry also sets. */
  arrowType?: ArrowType;
}

export const SELECT: ToolDef = { id: 'selection', tool: 'selection', label: 'Select', key: 'V', icon: MousePointer2, line: 'select' };
export const HAND: ToolDef = { id: 'hand', tool: 'hand', label: 'Hand', key: 'H', icon: Hand, line: 'hand' };
export const DRAW: ToolDef = { id: 'freedraw', tool: 'freedraw', label: 'Draw', key: 'P', icon: Pencil };
export const TEXT: ToolDef = { id: 'text', tool: 'text', label: 'Text', key: 'T', icon: Type, line: 'text' };
export const IMAGE: ToolDef = { id: 'image', tool: 'image', label: 'Image', key: '9', icon: Image, line: 'cover' };
export const FRAME: ToolDef = { id: 'frame', tool: 'frame', label: 'Frame', key: 'F', icon: Frame };
export const ERASER: ToolDef = { id: 'eraser', tool: 'eraser', label: 'Eraser', key: 'E', icon: Eraser, line: 'eraser' };
export const LASER: ToolDef = { id: 'laser', tool: 'laser', label: 'Laser pointer', key: 'K', icon: Crosshair };

export const SHAPES: readonly ToolDef[] = [
  { id: 'rectangle', tool: 'rectangle', label: 'Rectangle', key: 'R', icon: Square },
  { id: 'diamond', tool: 'diamond', label: 'Diamond', key: 'D', icon: Diamond },
  { id: 'ellipse', tool: 'ellipse', label: 'Ellipse', key: 'O', icon: Circle },
];

export const ARROWS: readonly ToolDef[] = [
  { id: 'arrow', tool: 'arrow', label: 'Arrow', key: 'A', icon: ArrowUpRight, line: 'arrows', arrowType: 'sharp' },
  { id: 'elbow', tool: 'arrow', label: 'Elbow arrow', icon: CornerDownRight, line: 'elbow', arrowType: 'elbow' },
  { id: 'line', tool: 'line', label: 'Line', key: 'L', icon: Minus },
];

/** The entry of a dropdown that is current: for arrows the arrow type decides between Arrow and Elbow arrow. */
export function currentEntry(entries: readonly ToolDef[], tool: ToolType, arrowType: ArrowType): ToolDef | undefined {
  const matching = entries.filter((entry) => entry.tool === tool);
  if (matching.length <= 1) return matching[0];
  return matching.find((entry) => (entry.arrowType === 'elbow') === (arrowType === 'elbow'));
}

/**
 * The entry a dropdown button shows: the current one while its group is in use, otherwise the last one used (the first
 * entry before anything was used), so the button always draws what a click on it would start.
 */
export function shownEntry(entries: readonly ToolDef[], tool: ToolType, arrowType: ArrowType, lastUsedId: string | null): ToolDef {
  const first = entries[0];
  if (!first) throw new Error('A dropdown needs at least one entry');
  return currentEntry(entries, tool, arrowType) ?? entries.find((entry) => entry.id === lastUsedId) ?? first;
}

/** The id to remember after a change of tool, or `previous` when the tool is outside the group. */
export function rememberEntry(entries: readonly ToolDef[], tool: ToolType, arrowType: ArrowType, previous: string | null): string | null {
  return currentEntry(entries, tool, arrowType)?.id ?? previous;
}

/** The pen and the laser pointer share the Draw flyout of the desktop dock (the phone dock keeps the pen as "Draw"). */
export const PEN: ToolDef = { ...DRAW, label: 'Pen', line: 'draw' };
export const DRAWING: readonly ToolDef[] = [PEN, LASER];

/** A dock button that opens a flyout of tools: its name, its drawing before any tool of it was used, and its tools. */
export interface ToolGroup {
  name: string;
  line: LineName;
  entries: readonly ToolDef[];
}

export const TOOL_GROUPS = {
  shapes: { name: 'Shapes', line: 'shapes', entries: SHAPES },
  arrows: { name: 'Arrows and lines', line: 'arrows', entries: ARROWS },
  draw: { name: 'Draw', line: 'draw', entries: DRAWING },
} as const satisfies Record<string, ToolGroup>;
