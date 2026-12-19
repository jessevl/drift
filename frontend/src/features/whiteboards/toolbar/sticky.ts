/**
 * @file sticky.ts
 * @description The Sticky note tool. Excalidraw has no sticky tool, so a note is a plain rectangle in the butter hue with a bound text, dropped at the middle of the view and selected so the style bar offers its colors at once.
 * Used by: the tool dock.
 */
import { CaptureUpdateAction, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { HUES } from '@frameer/lib/hues';

const WIDTH = 170;
const HEIGHT = 140;

/** Adds a sticky note at the middle of the view and selects it. */
export function addStickyNote(api: ExcalidrawImperativeAPI): void {
  const state = api.getAppState();
  const butter = HUES.find((hue) => hue.name === 'yellow') ?? HUES[0];
  if (!butter) return;
  const x = -state.scrollX + state.width / 2 / state.zoom.value - WIDTH / 2;
  const y = -state.scrollY + state.height / 2 / state.zoom.value - HEIGHT / 2;
  const created = convertToExcalidrawElements([
    {
      type: 'rectangle',
      x,
      y,
      width: WIDTH,
      height: HEIGHT,
      backgroundColor: butter.light.fill.toLowerCase(),
      strokeColor: butter.light.stroke.toLowerCase(),
      strokeWidth: 1,
      roughness: 0,
      fillStyle: 'solid',
      roundness: null,
      label: { text: 'Note', fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top' },
    },
  ]);
  const note = created.find((element) => element.type === 'rectangle');
  if (!note) return;
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...created],
    // The partial app state is Excalidraw's own shape; updateScene types it as the whole.
    appState: { selectedElementIds: { [note.id]: true }, selectedGroupIds: {} } as unknown as AppState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  api.setActiveTool({ type: 'selection' });
}
