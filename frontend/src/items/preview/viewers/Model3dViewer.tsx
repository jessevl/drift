/**
 * @file Model3dViewer.tsx
 * @description STL and 3MF models in a three.js scene (its own lazy chunk, loaded only when one of these files opens): orbit with mouse and touch (pinch zoom, two-finger pan), keyboard (arrows turn, + and - zoom, 0 resets), Wireframe and Grid toggles, the size in millimetres and the triangle count in the footer. STL is parsed in a worker; files over 100 MB or 5 million triangles show "Too large to preview" with Download. There is no auto-rotation, so reduced-motion settings need no special case. The first time a signed-in person opens a model that has no thumbnail, a 512 × 384 picture of it is sent to the server as the thumbnail.
 * Used by: the preview registry; the public share page.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { putThumbnail } from '@/api/itemsApi';
import { formatBytes } from '@/lib/format';
import type { ViewerProps } from '../registry';
import { fetchBuffer } from './helpers';
import { MAX_MODEL_BYTES, MAX_TRIANGLES, stlTriangleCount, withinLimits } from './model3dLimits';
import type { ModelStats } from './modelScene';
import { ViewerLoading, ViewerMessage } from './shared';

const posted = new Set<string>();

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; stats: ModelStats };

/** Parses an STL in a worker; resolves with its vertex positions. */
function parseStl(buffer: ArrayBuffer, signal: AbortSignal): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./stl.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => worker.terminate();
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = (event: MessageEvent<{ positions?: Float32Array; error?: string }>) => {
      stop();
      if (event.data.positions) resolve(event.data.positions);
      else reject(new Error(event.data.error ?? 'The model cannot be read'));
    };
    worker.onerror = () => {
      stop();
      reject(new Error('The model cannot be read'));
    };
    worker.postMessage(buffer, [buffer]);
  });
}

export function Model3dViewer({ item, source, mode }: ViewerProps) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<import('./modelScene').ModelScene | null>(null);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [wireframe, setWireframe] = useState(false);
  const [grid, setGrid] = useState(true);
  const compact = mode === 'compact';
  const isStl = /\.stl$/i.test(item.name) || source.mime === 'model/stl' || source.mime === 'application/sla';
  const tooBig = !withinLimits(source.size, 0);
  const signedIn = source.token !== '';
  const thumbed = Object.keys(source.thumbs).length > 0;

  useEffect(() => {
    const target = host.current;
    if (!target || tooBig) return;
    const abort = new AbortController();
    let created: import('./modelScene').ModelScene | null = null;
    void (async () => {
      try {
        const [{ ModelScene }, buffer] = await Promise.all([import('./modelScene'), fetchBuffer(source.url, abort.signal)]);
        if (abort.signal.aborted) return;
        if (isStl && !withinLimits(buffer.byteLength, stlTriangleCount(buffer))) {
          setState({ status: 'error', message: 'too large' });
          return;
        }
        created = new ModelScene(target);
        scene.current = created;
        let stats: ModelStats;
        if (isStl) {
          stats = created.setStl(await parseStl(buffer, abort.signal));
        } else {
          const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
          const group = new ThreeMFLoader().parse(buffer);
          group.rotation.x = -Math.PI / 2; // 3MF is Z up
          group.updateMatrixWorld(true);
          stats = created.setModel(group);
        }
        if (abort.signal.aborted) return;
        if (stats.triangles > MAX_TRIANGLES) {
          setState({ status: 'error', message: 'too large' });
          return;
        }
        setState({ status: 'ready', stats });
        // A signed-in person opening a model the server drew no picture of gives it one.
        if (signedIn && !thumbed && !posted.has(source.sha)) {
          void created
            .thumbnail()
            .then((blob) => {
              posted.add(source.sha);
              return blob ? putThumbnail(item.id, blob) : undefined;
            })
            .catch(() => posted.delete(source.sha));
        }
      } catch (error) {
        if (!abort.signal.aborted) setState({ status: 'error', message: error instanceof Error ? error.message : 'error' });
      }
    })();
    return () => {
      abort.abort();
      created?.dispose();
      scene.current = null;
    };
  }, [source.url, source.sha, signedIn, thumbed, item.id, isStl, tooBig]);

  const onKey = (event: KeyboardEvent) => {
    const s = scene.current;
    if (!s || event.ctrlKey || event.metaKey || event.altKey) return;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => s.orbit(-0.15, 0),
      ArrowRight: () => s.orbit(0.15, 0),
      ArrowUp: () => s.orbit(0, 0.15),
      ArrowDown: () => s.orbit(0, -0.15),
      '+': () => s.zoom(0.85),
      '=': () => s.zoom(0.85),
      '-': () => s.zoom(1.15),
      '0': () => s.reset(),
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      action();
    }
  };

  if (tooBig || (state.status === 'error' && state.message === 'too large')) {
    return <ViewerMessage source={source}>Too large to preview ({formatBytes(source.size)}; the limit is {formatBytes(MAX_MODEL_BYTES)} and {MAX_TRIANGLES.toLocaleString('en')} triangles). Download it to open it in a 3D app.</ViewerMessage>;
  }
  if (state.status === 'error') return <ViewerMessage source={source}>This model can’t be shown here.</ViewerMessage>;

  const toggle = 'inline-flex h-8 items-center rounded-full border border-[var(--line-2)] px-3 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
  const stats = state.status === 'ready' ? state.stats : null;
  return (
    <div
      className={`flex w-full flex-col overflow-hidden bg-[var(--paper-2)] ${compact ? 'h-[220px] rounded-[13px] border border-[var(--line)]' : 'h-full rounded-[6px]'}`}
      data-testid="viewer-model3d"
      tabIndex={0}
      aria-label={`3D model ${item.name}. Arrow keys turn it, plus and minus zoom, 0 resets.`}
      onKeyDown={onKey}
    >
      <div className="relative min-h-0 flex-1 touch-none">
        <div ref={host} className="absolute inset-0" />
        {state.status === 'loading' ? <ViewerLoading label="Opening the model…" /> : null}
      </div>
      {compact ? null : (
        <div className="flex h-11 flex-none items-center gap-2 border-t border-[var(--line)] bg-[var(--paper)] px-3 text-[13px] text-[var(--ink-2)]">
          <button type="button" aria-pressed={wireframe} onClick={() => { setWireframe(!wireframe); scene.current?.setWireframe(!wireframe); }} className={toggle}>
            Wireframe
          </button>
          <button type="button" aria-pressed={grid} onClick={() => { setGrid(!grid); scene.current?.setGrid(!grid); }} className={toggle}>
            Grid
          </button>
          {stats ? (
            <span className="ml-auto tabular-nums" data-testid="model3d-stats">
              {stats.size.x.toFixed(1)} × {stats.size.y.toFixed(1)} × {stats.size.z.toFixed(1)} mm · {Math.round(stats.triangles).toLocaleString('en')} triangles
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
