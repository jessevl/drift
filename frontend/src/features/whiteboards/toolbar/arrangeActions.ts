/**
 * @file arrangeActions.ts
 * @description The Arrange group's actions on the canvas: align, distribute, group, ungroup and lock the selection, and open Excalidraw's link editor. Align and the grouping go through `updateScene`, so each is one undo step and the changed elements bump their version and sync like any edit.
 *
 * Text bound to a shape moves with it. Arrows bound to moved shapes are not rerouted until Excalidraw next touches them.
 * Used by: ArrangeGroup.
 */
import { CaptureUpdateAction, newElementWith } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { alignShifts, distributeShifts, type AlignMode, type Box, type Shifts } from './arrange';

function selectedElements(api: ExcalidrawImperativeAPI): { scene: readonly ExcalidrawElement[]; selected: ExcalidrawElement[] } {
  const scene = api.getSceneElementsIncludingDeleted();
  const ids = api.getAppState().selectedElementIds;
  return { scene, selected: scene.filter((element) => ids[element.id] && !element.isDeleted) };
}

/** The selected elements that move as units: bound text follows its shape and is not a unit of its own. */
function unitsOf(selected: readonly ExcalidrawElement[]): Box[] {
  return selected.filter((element) => !(element.type === 'text' && element.containerId)).map((e) => ({ id: e.id, x: e.x, y: e.y, width: e.width, height: e.height }));
}

function applyShifts(api: ExcalidrawImperativeAPI, shifts: Shifts): void {
  if (shifts.size === 0) return;
  const { scene } = selectedElements(api);
  const byId = new Map(scene.map((element) => [element.id, element]));
  const moves = new Map<string, { dx: number; dy: number }>();
  for (const [id, shift] of shifts) {
    moves.set(id, shift);
    for (const bound of byId.get(id)?.boundElements ?? []) if (bound.type === 'text') moves.set(bound.id, shift);
  }
  const elements = scene.map((element) => {
    const move = moves.get(element.id);
    return move ? newElementWith(element, { x: element.x + move.dx, y: element.y + move.dy }) : element;
  });
  api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

export function alignSelection(api: ExcalidrawImperativeAPI, mode: AlignMode): void {
  applyShifts(api, alignShifts(unitsOf(selectedElements(api).selected), mode));
}

export function distributeSelection(api: ExcalidrawImperativeAPI, axis: 'x' | 'y'): void {
  applyShifts(api, distributeShifts(unitsOf(selectedElements(api).selected), axis));
}

/** Puts the selected elements in one new group (the outermost, which is last in `groupIds`). */
export function groupSelection(api: ExcalidrawImperativeAPI): void {
  const { scene, selected } = selectedElements(api);
  if (selected.length < 2) return;
  const groupId = crypto.randomUUID();
  const ids = new Set(selected.map((element) => element.id));
  api.updateScene({
    elements: scene.map((element) => (ids.has(element.id) ? newElementWith(element, { groupIds: [...element.groupIds, groupId] }) : element)),
    appState: { selectedGroupIds: { [groupId]: true } } as unknown as AppState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Takes the selected groups apart (one level: the outermost group of each). */
export function ungroupSelection(api: ExcalidrawImperativeAPI): void {
  const { scene, selected } = selectedElements(api);
  const outermost = new Set(selected.flatMap((element) => element.groupIds.slice(-1)));
  if (outermost.size === 0) return;
  api.updateScene({
    elements: scene.map((element) => (element.groupIds.some((id) => outermost.has(id)) ? newElementWith(element, { groupIds: element.groupIds.filter((id) => !outermost.has(id)) }) : element)),
    appState: { selectedGroupIds: {} } as unknown as AppState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Locks the selection. Locked elements cannot be selected, so the selection is cleared; `unlockAll` undoes it. */
export function lockSelection(api: ExcalidrawImperativeAPI): void {
  const { scene, selected } = selectedElements(api);
  if (selected.length === 0) return;
  const ids = new Set(selected.map((element) => element.id));
  api.updateScene({
    elements: scene.map((element) => (ids.has(element.id) ? newElementWith(element, { locked: true }) : element)),
    appState: { selectedElementIds: {}, selectedGroupIds: {} } as unknown as AppState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Unlocks every locked element of the board. */
export function unlockAll(api: ExcalidrawImperativeAPI): void {
  const scene = api.getSceneElementsIncludingDeleted();
  if (!scene.some((element) => element.locked && !element.isDeleted)) return;
  api.updateScene({
    elements: scene.map((element) => (element.locked ? newElementWith(element, { locked: false }) : element)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}
