/**
 * @file toolbarState.ts
 * @description What the toolbar needs to know about the canvas: the active tool, the selection, the style of the selection (or the style new elements will get), the zoom. Pure functions, so the canvas can compare two states and re-render the toolbar only when something it shows changed.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (getCategory, getCaps, getCommon) and ExcalidrawFullscreen.tsx (the change tracking)
 *
 * It derives a
 * small value instead, which also keeps the React Compiler rules about refs satisfied.
 * Used by: the whiteboard canvas, the toolbar.
 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, ToolType } from '@excalidraw/excalidraw/types';
import type { ArrowType } from './toolModel';

/** Which controls make sense for what is selected, or for the tool about to draw. */
export type Category = 'shape' | 'line' | 'text' | 'freedraw' | 'image' | 'none';

export interface StyleValues {
  strokeColor: string;
  backgroundColor: string;
  strokeWidth: number;
  strokeStyle: string;
  fillStyle: string;
  roughness: number;
  opacity: number;
  rounded: boolean;
  fontSize: number;
  fontFamily: number;
  textAlign: string;
  arrowType: ArrowType;
  startArrowhead: string | null;
  endArrowhead: string | null;
  /** Properties on which a mixed selection disagrees: the toolbar shows no value for them. */
  mixed: readonly (keyof Omit<StyleValues, 'mixed'>)[];
}

export interface ToolbarState {
  tool: ToolType;
  /** Zoom as a ratio (1 = 100%). */
  zoom: number;
  selected: readonly ExcalidrawElement[];
  style: StyleValues;
  /** The dot grid is on. */
  grid: boolean;
  /** Where the view is (scroll in scene units, size in pixels), so the style bar can follow the selection. */
  view: ViewValues;
}

export interface ViewValues {
  scrollX: number;
  scrollY: number;
  width: number;
  height: number;
}

export const INITIAL_TOOLBAR_STATE: ToolbarState = {
  tool: 'selection',
  zoom: 1,
  selected: [],
  grid: false,
  view: { scrollX: 0, scrollY: 0, width: 1200, height: 800 },
  style: {
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    strokeStyle: 'solid',
    fillStyle: 'solid',
    roughness: 1,
    opacity: 100,
    rounded: true,
    fontSize: 20,
    fontFamily: 5,
    textAlign: 'left',
    arrowType: 'round',
    startArrowhead: null,
    endArrowhead: 'arrow',
    mixed: [],
  },
};

/** The category of controls: what is selected decides, else the tool in use. */
export function categoryOf(tool: ToolType, selected: readonly ExcalidrawElement[]): Category {
  if (selected.length > 0) {
    const kinds = new Set(selected.map((element) => element.type));
    if (kinds.has('text')) return 'text';
    if (kinds.has('freedraw')) return 'freedraw';
    if (kinds.has('image')) return 'image';
    if (kinds.has('arrow') || kinds.has('line')) return 'line';
    if (kinds.has('rectangle') || kinds.has('diamond') || kinds.has('ellipse')) return 'shape';
    return 'none';
  }
  if (tool === 'rectangle' || tool === 'diamond' || tool === 'ellipse') return 'shape';
  if (tool === 'arrow' || tool === 'line') return 'line';
  if (tool === 'text') return 'text';
  if (tool === 'freedraw') return 'freedraw';
  return 'none';
}

/** The controls a category shows. */
export function capabilitiesOf(category: Category) {
  return {
    stroke: category !== 'image' && category !== 'none',
    fill: category === 'shape',
    strokeWidth: category !== 'image' && category !== 'none' && category !== 'text',
    strokeStyle: category === 'shape' || category === 'line',
    roughness: category === 'shape' || category === 'line',
    edges: category === 'shape',
    opacity: category !== 'none',
    text: category === 'text',
  };
}

/** The value all elements share, or the first one's when they differ. */
function common<T>(elements: readonly ExcalidrawElement[], read: (element: ExcalidrawElement) => T | undefined, fallback: T): T {
  const first = elements[0] ? read(elements[0]) : undefined;
  return first ?? fallback;
}

/** Whether the elements that have the property disagree on it. */
function differs<T>(elements: readonly ExcalidrawElement[], read: (element: ExcalidrawElement) => T | undefined): boolean {
  const values = elements.map(read).filter((value) => value !== undefined);
  return values.some((value) => value !== values[0]);
}

/** The arrowhead the selected arrows share (the first one's when they differ), or the next arrow's. */
function arrowheadOf(selected: readonly ExcalidrawElement[], side: 'startArrowhead' | 'endArrowhead', fallback: string | null): string | null {
  const arrow = selected.find((element) => element.type === 'arrow');
  if (!arrow || !(side in arrow)) return fallback;
  return (arrow as unknown as Record<typeof side, string | null>)[side];
}

function arrowTypeOf(element: ExcalidrawElement | undefined, fallback: ArrowType): ArrowType {
  if (!element || element.type !== 'arrow') return fallback;
  if ('elbowed' in element && element.elbowed) return 'elbow';
  return element.roundness ? 'round' : 'sharp';
}


/** The properties a selection of several elements does not agree on. */
function mixedProperties(selected: readonly ExcalidrawElement[], texts: readonly ExcalidrawElement[]): StyleValues['mixed'] {
  if (selected.length < 2) return [];
  const mixed: StyleValues['mixed'][number][] = [];
  if (differs(selected, (e) => e.strokeColor)) mixed.push('strokeColor');
  if (differs(selected, (e) => e.backgroundColor)) mixed.push('backgroundColor');
  if (differs(selected, (e) => e.strokeWidth)) mixed.push('strokeWidth');
  if (differs(selected, (e) => e.strokeStyle)) mixed.push('strokeStyle');
  if (differs(selected, (e) => e.fillStyle)) mixed.push('fillStyle');
  if (differs(selected, (e) => e.roughness)) mixed.push('roughness');
  if (differs(selected, (e) => e.opacity)) mixed.push('opacity');
  if (differs(selected, (e) => e.roundness != null)) mixed.push('rounded');
  const arrows = selected.filter((e) => e.type === 'arrow');
  if (differs(arrows, (e) => String((e as unknown as { startArrowhead: unknown }).startArrowhead))) mixed.push('startArrowhead');
  if (differs(arrows, (e) => String((e as unknown as { endArrowhead: unknown }).endArrowhead))) mixed.push('endArrowhead');
  if (differs(texts, (e) => (e.type === 'text' ? e.fontSize : undefined))) mixed.push('fontSize');
  if (differs(texts, (e) => (e.type === 'text' ? e.fontFamily : undefined))) mixed.push('fontFamily');
  if (differs(texts, (e) => (e.type === 'text' ? e.textAlign : undefined))) mixed.push('textAlign');
  return mixed;
}

/** The toolbar state for the canvas as it is now. `scene` holds every element, deleted ones included. */
export function deriveToolbarState(scene: readonly ExcalidrawElement[], appState: AppState): ToolbarState {
  const selectedIds = appState.selectedElementIds;
  const selected = scene.filter((element) => selectedIds[element.id] && !element.isDeleted);
  const texts = selected.filter((element) => element.type === 'text');
  return {
    tool: appState.activeTool.type === 'custom' ? 'selection' : appState.activeTool.type,
    zoom: appState.zoom.value,
    selected,
    grid: appState.gridModeEnabled,
    view: { scrollX: appState.scrollX, scrollY: appState.scrollY, width: appState.width, height: appState.height },
    style: {
      strokeColor: common(selected, (e) => e.strokeColor, appState.currentItemStrokeColor),
      backgroundColor: common(selected, (e) => e.backgroundColor, appState.currentItemBackgroundColor),
      strokeWidth: common(selected, (e) => e.strokeWidth, appState.currentItemStrokeWidth),
      strokeStyle: common(selected, (e) => e.strokeStyle, appState.currentItemStrokeStyle),
      fillStyle: common(selected, (e) => e.fillStyle, appState.currentItemFillStyle),
      roughness: common(selected, (e) => e.roughness, appState.currentItemRoughness),
      opacity: common(selected, (e) => e.opacity, appState.currentItemOpacity),
      rounded: selected.length > 0 ? selected[0]?.roundness != null : appState.currentItemRoundness === 'round',
      fontSize: common(texts, (e) => (e.type === 'text' ? e.fontSize : undefined), appState.currentItemFontSize),
      fontFamily: common(texts, (e) => (e.type === 'text' ? e.fontFamily : undefined), appState.currentItemFontFamily),
      textAlign: common(texts, (e) => (e.type === 'text' ? e.textAlign : undefined), appState.currentItemTextAlign),
      startArrowhead: arrowheadOf(selected, 'startArrowhead', appState.currentItemStartArrowhead),
      endArrowhead: arrowheadOf(selected, 'endArrowhead', appState.currentItemEndArrowhead),
      arrowType: arrowTypeOf(selected.find((e) => e.type === 'arrow'), appState.currentItemArrowType),
      mixed: mixedProperties(selected, texts),
    },
  };
}

function sameSelection(a: readonly ExcalidrawElement[], b: readonly ExcalidrawElement[]): boolean {
  return a.length === b.length && a.every((element, i) => element.id === b[i]?.id && element.version === b[i]?.version);
}

function sameView(a: ViewValues, b: ViewValues): boolean {
  return a.scrollX === b.scrollX && a.scrollY === b.scrollY && a.width === b.width && a.height === b.height;
}

/** Whether two states would draw the same toolbar. */
export function sameToolbarState(a: ToolbarState, b: ToolbarState): boolean {
  if (a.tool !== b.tool || a.zoom !== b.zoom || a.grid !== b.grid || !sameView(a.view, b.view) || !sameSelection(a.selected, b.selected)) return false;
  const keys = (Object.keys(a.style) as (keyof StyleValues)[]).filter((key) => key !== 'mixed');
  return keys.every((key) => a.style[key] === b.style[key]) && a.style.mixed.join() === b.style.mixed.join();
}
