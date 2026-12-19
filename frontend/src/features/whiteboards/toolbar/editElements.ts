/**
 * @file editElements.ts
 * @description What the toolbar does to the canvas: restyle the selected elements (and the style new ones get), delete them, and ask Excalidraw for the actions that have no public API (duplicate, layer order) by sending its own keyboard shortcuts.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (the property handlers, delete, duplicate and layer buttons)
 *
 * Every change goes through `updateScene` with `CaptureUpdateAction.IMMEDIATELY`, so it is one undo step, and
 * `newElementWith`, which bumps the element's version and nonce so the change merges and syncs like any other edit.
 * Used by: the property bar and the toolbar.
 */
import { CaptureUpdateAction, newElementWith, ROUNDNESS } from '@excalidraw/excalidraw';
import type { ExcalidrawElement, ExcalidrawTextElement, FillStyle, StrokeStyle } from '@excalidraw/excalidraw/element/types';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { boundTextMax, boundTextPosition, fontString, measureText, wrapText } from './textMetrics';

/** The style properties the toolbar can set. */
export interface StylePatch {
  strokeColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  strokeStyle?: StrokeStyle;
  fillStyle?: FillStyle;
  roughness?: number;
  opacity?: number;
  rounded?: boolean;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: ExcalidrawTextElement['textAlign'];
  arrowType?: 'sharp' | 'round' | 'elbow';
  startArrowhead?: string | null;
  endArrowhead?: string | null;
}

type ElementPatch = Record<string, unknown>;

/** A text element restyled: its new size, and for text inside a shape its wrapped text and position. */
function restyledText(text: ExcalidrawTextElement, container: ExcalidrawElement | undefined, patch: StylePatch): ElementPatch {
  const fontSize = patch.fontSize ?? text.fontSize;
  const fontFamily = patch.fontFamily ?? text.fontFamily;
  const textAlign = patch.textAlign ?? text.textAlign;
  const font = fontString(fontSize, fontFamily);
  if (!container) {
    return { fontSize, fontFamily, textAlign, ...measureText(text.text, font, fontSize, text.lineHeight) };
  }
  const wrapped = wrapText(text.originalText, font, boundTextMax(container.type, container.width));
  const box = measureText(wrapped, font, fontSize, text.lineHeight);
  return { fontSize, fontFamily, textAlign, text: wrapped, ...box, ...boundTextPosition(container, { ...box, textAlign, verticalAlign: text.verticalAlign }) };
}

/** The changes `patch` makes to one element. Empty when the property does not apply to it. */
function elementPatch(element: ExcalidrawElement, byId: ReadonlyMap<string, ExcalidrawElement>, patch: StylePatch): ElementPatch {
  const out: ElementPatch = {};
  const isText = element.type === 'text';
  if (patch.strokeColor !== undefined) out.strokeColor = patch.strokeColor;
  if (patch.opacity !== undefined) out.opacity = patch.opacity;
  if (!isText) {
    if (patch.backgroundColor !== undefined) out.backgroundColor = patch.backgroundColor;
    if (patch.fillStyle !== undefined) out.fillStyle = patch.fillStyle;
    if (patch.strokeWidth !== undefined) out.strokeWidth = patch.strokeWidth;
    if (patch.strokeStyle !== undefined) out.strokeStyle = patch.strokeStyle;
    if (patch.roughness !== undefined) out.roughness = patch.roughness;
    if (patch.rounded !== undefined && element.type !== 'ellipse') {
      const linear = element.type === 'line' || element.type === 'arrow';
      out.roundness = patch.rounded ? { type: linear ? ROUNDNESS.PROPORTIONAL_RADIUS : ROUNDNESS.ADAPTIVE_RADIUS } : null;
    }
  }
  if (element.type === 'arrow') {
    // An existing arrow cannot become an elbow arrow (Excalidraw reroutes those itself), but it can lose or gain its curve.
    if (patch.arrowType === 'sharp') out.roundness = null;
    if (patch.arrowType === 'round') out.roundness = { type: ROUNDNESS.PROPORTIONAL_RADIUS };
    if (patch.startArrowhead !== undefined) out.startArrowhead = patch.startArrowhead;
    if (patch.endArrowhead !== undefined) out.endArrowhead = patch.endArrowhead;
  }
  if (element.type === 'text' && (patch.fontSize !== undefined || patch.fontFamily !== undefined || patch.textAlign !== undefined)) {
    Object.assign(out, restyledText(element, element.containerId ? byId.get(element.containerId) : undefined, patch));
  }
  return out;
}

/** The new-element style for the app state, so shapes drawn next look like the last choice. */
function appStatePatch(patch: StylePatch): Partial<AppState> {
  const out: Partial<AppState> = {};
  if (patch.strokeColor !== undefined) out.currentItemStrokeColor = patch.strokeColor;
  if (patch.backgroundColor !== undefined) out.currentItemBackgroundColor = patch.backgroundColor;
  if (patch.fillStyle !== undefined) out.currentItemFillStyle = patch.fillStyle;
  if (patch.strokeWidth !== undefined) out.currentItemStrokeWidth = patch.strokeWidth;
  if (patch.strokeStyle !== undefined) out.currentItemStrokeStyle = patch.strokeStyle;
  if (patch.roughness !== undefined) out.currentItemRoughness = patch.roughness;
  if (patch.opacity !== undefined) out.currentItemOpacity = patch.opacity;
  if (patch.rounded !== undefined) out.currentItemRoundness = patch.rounded ? 'round' : 'sharp';
  if (patch.fontSize !== undefined) out.currentItemFontSize = patch.fontSize;
  if (patch.fontFamily !== undefined) out.currentItemFontFamily = patch.fontFamily as AppState['currentItemFontFamily'];
  if (patch.textAlign !== undefined) out.currentItemTextAlign = patch.textAlign;
  if (patch.arrowType !== undefined) out.currentItemArrowType = patch.arrowType;
  if (patch.startArrowhead !== undefined) out.currentItemStartArrowhead = patch.startArrowhead as AppState['currentItemStartArrowhead'];
  if (patch.endArrowhead !== undefined) out.currentItemEndArrowhead = patch.endArrowhead as AppState['currentItemEndArrowhead'];
  return out;
}

/** The ids the selection acts on: the selected elements and the text bound to selected shapes. */
function targetIds(scene: readonly ExcalidrawElement[], selected: AppState['selectedElementIds']): Set<string> {
  const ids = new Set<string>();
  for (const element of scene) {
    if (!selected[element.id] || element.isDeleted) continue;
    ids.add(element.id);
    for (const bound of element.boundElements ?? []) if (bound.type === 'text') ids.add(bound.id);
  }
  return ids;
}

/** Restyles the selection and sets the style for the next elements. */
export function applyStyle(api: ExcalidrawImperativeAPI, patch: StylePatch): void {
  const scene = api.getSceneElementsIncludingDeleted();
  const ids = targetIds(scene, api.getAppState().selectedElementIds);
  const byId = new Map(scene.map((element) => [element.id, element]));
  const elements = scene.map((element) => {
    if (!ids.has(element.id)) return element;
    const changes = elementPatch(element, byId, patch);
    return Object.keys(changes).length > 0 ? newElementWith(element, changes) : element;
  });
  api.updateScene({ elements, appState: appStatePatch(patch) as AppState, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

/** Deletes the selection (its bound text goes with it). */
export function deleteSelection(api: ExcalidrawImperativeAPI): void {
  const scene = api.getSceneElementsIncludingDeleted();
  const ids = targetIds(scene, api.getAppState().selectedElementIds);
  if (ids.size === 0) return;
  api.updateScene({
    elements: scene.map((element) => (ids.has(element.id) ? newElementWith(element, { isDeleted: true }) : element)),
    appState: { selectedElementIds: {} } as AppState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

export type LayerMove = 'back' | 'backward' | 'forward' | 'front';

const LAYER_KEYS: Record<LayerMove, { key: string; code: string; shift: boolean }> = {
  backward: { key: '[', code: 'BracketLeft', shift: false },
  forward: { key: ']', code: 'BracketRight', shift: false },
  back: { key: '{', code: 'BracketLeft', shift: true },
  front: { key: '}', code: 'BracketRight', shift: true },
};

const isApple = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Sends one of Excalidraw's own shortcuts (Ctrl or Cmd plus a key). It is sent to the canvas of the board `from` belongs
 * to, so a page with several embedded boards acts on the right one and the keys do not reach the page editor.
 */
function pressShortcut(from: Element, key: string, code: string, shift: boolean): void {
  const apple = isApple();
  const target = from.closest('[data-whiteboard-root]')?.querySelector('.excalidraw') ?? document;
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey: shift, metaKey: apple, ctrlKey: !apple, bubbles: true, cancelable: true }));
}

/** Opens Excalidraw's link editor for the selection (Ctrl or Cmd + K). */
export function linkSelection(from: Element): void {
  pressShortcut(from, 'k', 'KeyK', false);
}

/** Moves the selection in the stack of elements. Excalidraw has no API for it, so this presses its shortcut. */
export function moveLayer(from: Element, move: LayerMove): void {
  const { key, code, shift } = LAYER_KEYS[move];
  pressShortcut(from, key, code, shift);
}

/** Duplicates the selection with Excalidraw's own action (Ctrl or Cmd + D). */
export function duplicateSelection(from: Element): void {
  pressShortcut(from, 'd', 'KeyD', false);
}

/** Undo and redo run Excalidraw's history through its shortcuts, as the public API has no calls for them. */
export function stepHistory(from: Element, direction: 'undo' | 'redo'): void {
  pressShortcut(from, direction === 'undo' ? 'z' : 'Z', 'KeyZ', direction === 'redo');
}
