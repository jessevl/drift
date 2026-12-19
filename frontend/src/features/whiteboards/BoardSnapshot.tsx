/**
 * @file BoardSnapshot.tsx
 * @description A snapshot of a whiteboard drawn read-only by Excalidraw (pan and zoom, no editing), for the Versions tab's preview and scrubber. It loads the snapshot's document from the version endpoint, shows its images through the normal asset path, and fits the drawing into the view.
 *
 * The preview is the drawing itself, not text: a board's text elements would say little about what changed.
 * Used by: BoardSnapshotOverlay (the whiteboard view while a version is previewed).
 */
import './excalidrawAssets';
import '@excalidraw/excalidraw/index.css';
import './whiteboard.css';
import { useEffect, useMemo, useState } from 'react';
import { Excalidraw, restoreElements } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { CURRENT_VERSION_ID, fetchVersionDoc, type PageVersion } from '@/api/pageVersionsApi';
import { useIsDarkMode } from '@/app/hooks/useIsDarkMode';
import { loadStoredFiles } from './files';
import { orderedElements, parseBoard } from './scene';

function Drawing({ doc }: { doc: Record<string, unknown> }) {
  const dark = useIsDarkMode();
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const board = useMemo(() => parseBoard(JSON.stringify(doc)), [doc]);
  const initial = useMemo(() => restoreElements(orderedElements(board), null), [board]);

  useEffect(() => {
    if (!api) return;
    let live = true;
    void loadStoredFiles(board.files, new Set()).then((files) => {
      if (live && files.length > 0) api.addFiles(files);
    });
    return () => {
      live = false;
    };
  }, [api, board]);

  return (
    <div data-whiteboard-root data-readonly="true" className="drift-board absolute inset-0">
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={{ elements: initial, appState: { viewBackgroundColor: 'transparent' }, scrollToContent: true }}
        viewModeEnabled
        theme={dark ? 'dark' : 'light'}
        handleKeyboardGlobally={false}
        autoFocus={false}
        UIOptions={{ canvasActions: { changeViewBackgroundColor: false, clearCanvas: false, export: false, loadScene: false, toggleTheme: false, saveAsImage: false } }}
      />
    </div>
  );
}

export default function BoardSnapshot({ itemId, version }: { itemId: string; version: PageVersion }) {
  const [loaded, setLoaded] = useState<{ id: string; doc: Record<string, unknown> } | null>(null);
  const [failedId, setFailedId] = useState('');

  useEffect(() => {
    let live = true;
    // A snapshot never changes; the current version is read the same way.
    fetchVersionDoc(itemId, version.id || CURRENT_VERSION_ID)
      .then((doc) => live && setLoaded({ id: version.id, doc }))
      .catch(() => live && setFailedId(version.id));
    return () => {
      live = false;
    };
  }, [itemId, version.id]);

  if (failedId === version.id) {
    return (
      <p role="alert" className="py-8 text-center text-sm text-[var(--ink-2)]">
        This version could not be loaded. It may have been removed from the history.
      </p>
    );
  }
  if (!loaded || loaded.id !== version.id) {
    return (
      <p role="status" aria-busy="true" className="py-8 text-center text-sm text-[var(--ink-2)]">
        Loading the version…
      </p>
    );
  }
  return (
    <div data-testid="board-snapshot" data-version={version.id} className="relative min-h-[300px] flex-1 overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
      <Drawing key={version.id} doc={loaded.doc} />
    </div>
  );
}
