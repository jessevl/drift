/**
 * @file boardActions.ts
 * @description Board-wide actions and lists of the whiteboard interface: the keyboard shortcuts list and the confirmed "Clear canvas".
 * Used by: RightGroup (phone sheet), BoardMenu.
 */
import { CaptureUpdateAction, newElementWith } from '@excalidraw/excalidraw';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useConfirmStore } from '@frameer/stores/confirmStore';

export const SHORTCUTS: readonly (readonly [string, string])[] = [
  ['Select', 'V'],
  ['Hand', 'H'],
  ['Rectangle, diamond, ellipse', 'R, D, O'],
  ['Arrow, line', 'A, L'],
  ['Draw', 'P'],
  ['Text', 'T'],
  ['Eraser', 'E'],
  ['Frame', 'F'],
  ['Laser pointer', 'K'],
  ['Undo, redo', 'Ctrl+Z, Ctrl+Shift+Z'],
  ['Duplicate', 'Ctrl+D'],
  ['Group, ungroup', 'Ctrl+G, Ctrl+Shift+G'],
  ['Zoom in, out', 'Ctrl+plus, Ctrl+minus'],
  ['Delete', 'Delete'],
];

/** Asks before it removes everything from the board; the removal is one undo step. */
export function confirmClear(api: ExcalidrawImperativeAPI): void {
  useConfirmStore.getState().requestConfirm({
    title: 'Clear canvas',
    message: 'Remove everything from this whiteboard?',
    detail: 'You can undo this right after, and earlier versions stay in Versions.',
    confirmLabel: 'Clear canvas',
    variant: 'danger',
    onConfirm: () => {
      api.updateScene({
        elements: api.getSceneElementsIncludingDeleted().map((element) => (element.isDeleted ? element : newElementWith(element, { isDeleted: true }))),
        appState: { selectedElementIds: {}, selectedGroupIds: {} } as unknown as AppState,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },
  });
}
