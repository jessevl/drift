/**
 * @file WhiteboardCanvas.tsx
 * @description The editable board: Excalidraw on the stage, wired to the sync engine, over a quiet dot grid that comes up around the pointer (hidden while grid mode is on). Edits are debounced (300 ms) into an element patch through `useItemDocument`; patches from other devices are merged with `mergeRemote`; images are stored as assets; an idle board gets a new thumbnail. The same component serves the full-page view and the embed in a page (`readOnly` until the embed is clicked).
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawFullscreen.tsx
 *
 * The board autosaves per element, so
 * two devices can draw on it at once: the document is `{ elements, appState, files }` (see scene.ts), only elements whose
 * `version` or `versionNonce` changed are sent, and the view (scroll, zoom) is not shared.
 * Excalidraw and its stylesheet load with this module, which only the lazy view, preview and embed slots import.
 * Used by: WhiteboardView, WhiteboardEmbed.
 */
import './excalidrawAssets';
import '@excalidraw/excalidraw/index.css';
import './whiteboard.css';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { CaptureUpdateAction, Excalidraw, restoreElements } from '@excalidraw/excalidraw';
import type { ExcalidrawElement, OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useIsDarkMode } from '@/app/hooks/useIsDarkMode';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemDocument } from '@/sync/useItemDocument';
import { loadStoredFiles, storeNewFiles } from './files';
import { mergeRemote } from './mergeRemote';
import { boardDocument, orderedElements, parseBoard, sceneChanged, stampsOf, type StoredFile } from './scene';
import { updateThumbnail } from './thumbnail';
import { thumbnailDelay } from './thumbnailPacing';
import { RemoteCursors } from './RemoteCursors';
import { BoardDots } from '@/items/pictures/LazyPictures';
import type { BoardPointer } from '@/items/pictures/boardDots';
import { useBoardPresence } from './useBoardPresence';
import { deriveToolbarState, INITIAL_TOOLBAR_STATE, sameToolbarState, type ToolbarState } from './toolbar/toolbarState';
import { WhiteboardToolbar } from './toolbar/WhiteboardToolbar';

/** How long after the last change the document is saved. */
const SAVE_DELAY_MS = 300;

interface WhiteboardCanvasProps {
  itemId: string;
  /** Drawing is off: the board can be looked at, panned and zoomed. */
  readOnly?: boolean;
  /** Inside a page: the toolbar is compact and the canvas does not take the keyboard from the page. */
  embedded?: boolean;
}

function Notice({ children }: { children: string }) {
  return <div className="flex h-full items-center justify-center px-6 text-center text-sm text-[var(--ink-2)]">{children}</div>;
}

/** Renders a thumbnail when the board has been quiet for a while, and when the board closes with one waiting. */
function useIdleThumbnail(itemId: string, enabled: boolean, docBytes: MutableRefObject<number>) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRenderedAt = useRef(0);
  const read = useRef<(() => { elements: readonly ExcalidrawElement[]; files: BinaryFiles }) | null>(null);

  const fire = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const snapshot = read.current?.();
    read.current = null;
    if (snapshot) {
      lastRenderedAt.current = Date.now();
      void updateThumbnail(itemId, snapshot.elements, snapshot.files);
    }
  }, [itemId]);

  useEffect(() => fire, [fire]);

  return useCallback(
    (api: ExcalidrawImperativeAPI) => {
      if (!enabled) return;
      read.current = () => ({ elements: api.getSceneElementsIncludingDeleted(), files: api.getFiles() });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(fire, thumbnailDelay(docBytes.current, lastRenderedAt.current, Date.now()));
    },
    [enabled, fire, docBytes],
  );
}

interface LoadedBoardProps {
  itemId: string;
  initialDoc: string | null;
  save: (content: Record<string, unknown>) => void;
  remoteRef: MutableRefObject<((doc: string) => void) | null>;
  readOnly: boolean;
  embedded: boolean;
}

function LoadedBoard({ itemId, initialDoc, save, remoteRef, readOnly, embedded }: LoadedBoardProps) {
  const dark = useIsDarkMode();
  const hasThumbnail = useItemsStore((s) => s.byId[itemId]?.thumbs != null);
  const boardName = useItemsStore((s) => s.byId[itemId]?.name.replace(/\.dboard$/, '') ?? 'whiteboard');
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [toolbar, setToolbar] = useState<ToolbarState>(INITIAL_TOOLBAR_STATE);
  // What Excalidraw is first given; later changes arrive through updateScene, never through initialData.
  const [initial] = useState(() => {
    const board = parseBoard(initialDoc);
    return { files: board.files, elements: restoreElements(orderedElements(board), null, { repairBindings: true }) };
  });
  // The element versions the document holds, so a change is told from an echo of what was just saved or merged.
  const known = useRef<Map<string, string>>(stampsOf(initial.elements));
  const stored = useRef<Record<string, StoredFile>>(initial.files);
  const sequence = useRef(0);
  const presence = useBoardPresence(itemId, !readOnly);
  // The dots under the board come up around the pointer; they run only while it has moved lately.
  const pointer = useRef<BoardPointer | null>(null);
  const [pointing, setPointing] = useState(false);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (settle.current) clearTimeout(settle.current);
  }, []);
  const docBytes = useRef(0);
  const scheduleThumbnail = useIdleThumbnail(itemId, !readOnly, docBytes);

  // Show the images the board already has.
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    void loadStoredFiles(initial.files, new Set()).then((files) => {
      if (!cancelled && files.length > 0) api.addFiles(files);
    });
    return () => {
      cancelled = true;
    };
  }, [api, initial.files]);

  // A board that never had a thumbnail gets one once it has been open for a while.
  useEffect(() => {
    if (api && !hasThumbnail && !readOnly) scheduleThumbnail(api);
    // Only when the board opens: a thumbnail that arrives later is not a reason to render another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  // Documents other devices changed: merge their elements into the canvas without touching what is being edited.
  useEffect(() => {
    remoteRef.current = (doc) => {
      if (!api) return;
      const board = parseBoard(doc);
      const merged = mergeRemote(api.getSceneElementsIncludingDeleted(), restoreElements(orderedElements(board), null), api.getAppState());
      known.current = stampsOf(merged);
      stored.current = { ...stored.current, ...board.files };
      api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
      void loadStoredFiles(board.files, new Set(Object.keys(api.getFiles()))).then((files) => {
        if (files.length > 0) api.addFiles(files);
      });
    };
    return () => {
      remoteRef.current = null;
    };
  }, [api, remoteRef]);

  const persist = useCallback(
    async (elements: readonly OrderedExcalidrawElement[], files: BinaryFiles) => {
      const turn = ++sequence.current;
      const withImages = await storeNewFiles(files, stored.current);
      // A newer change started while the images were being stored; it saves everything this one would.
      if (turn !== sequence.current) return;
      stored.current = withImages;
      known.current = stampsOf(elements);
      const content = boardDocument(elements, withImages);
      docBytes.current = JSON.stringify(content).length;
      save(content);
    },
    [save],
  );

  const handleChange = useCallback(
    (elements: readonly OrderedExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      const next = deriveToolbarState(elements, appState);
      setToolbar((previous) => (sameToolbarState(previous, next) ? previous : next));
      if (readOnly) return;
      const newImages = Object.keys(files).some((id) => !(id in stored.current));
      if (!newImages && !sceneChanged(known.current, elements)) return;
      void persist(elements, files);
      if (api) scheduleThumbnail(api);
    },
    [api, persist, readOnly, scheduleThumbnail],
  );

  return (
    <>
      {toolbar.grid ? null : <BoardDots view={toolbar.view} zoom={toolbar.zoom} pointer={pointer} live={pointing} className="pointer-events-none absolute inset-0" />}
      <Excalidraw
        excalidrawAPI={setApi}
        // A transparent background lets the stage's own paper show through, in both themes.
        initialData={{ elements: initial.elements, appState: { viewBackgroundColor: 'transparent' }, scrollToContent: true }}
        onChange={handleChange}
        onPointerUpdate={(payload) => {
          presence.onPointer(payload.pointer);
          pointer.current = { x: payload.pointer.x, y: payload.pointer.y, at: performance.now() };
          setPointing(true);
          if (settle.current) clearTimeout(settle.current);
          settle.current = setTimeout(() => setPointing(false), 2500);
        }}
        viewModeEnabled={readOnly}
        theme={dark ? 'dark' : 'light'}
        handleKeyboardGlobally={!embedded}
        autoFocus={!embedded}
        UIOptions={{ canvasActions: { changeViewBackgroundColor: false, clearCanvas: false, export: false, loadScene: false, toggleTheme: false, saveAsImage: false }, tools: { image: true } }}
      />
      <RemoteCursors cursors={presence.cursors} view={toolbar.view} zoom={toolbar.zoom} />
      {api && !readOnly ? <WhiteboardToolbar api={api} state={toolbar} dark={dark} boardName={boardName} compact={embedded} /> : null}
    </>
  );
}

export function WhiteboardCanvas({ itemId, readOnly = false, embedded = false }: WhiteboardCanvasProps) {
  const remoteRef = useRef<((doc: string) => void) | null>(null);
  const { document: state, save, flush } = useItemDocument(itemId, { onRemote: (doc) => remoteRef.current?.(doc), saveDelayMs: SAVE_DELAY_MS, redeliver: true });

  // An embed that goes back to viewing saves what is waiting.
  useEffect(() => {
    if (readOnly) void flush();
  }, [readOnly, flush]);

  if (state.status === 'loading') return <Notice>Opening the whiteboard…</Notice>;
  if (state.status === 'unavailable') return <Notice>This whiteboard is not on this device yet. Open it once while you are online.</Notice>;
  return (
    <div data-whiteboard-root data-readonly={readOnly} className="drift-board absolute inset-0">
      <LoadedBoard key={itemId} itemId={itemId} initialDoc={state.doc} save={save} remoteRef={remoteRef} readOnly={readOnly} embedded={embedded} />
    </div>
  );
}
