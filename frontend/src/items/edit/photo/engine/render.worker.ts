/**
 * @file render.worker.ts
 * @description The photo editor's render worker: full-size exports (saves and the paste queue), and screen previews on the CPU reference for devices without WebGL2 float render targets, so the page never freezes on a render.
 * Used by: renderClient.ts.
 */
import { computeMaps } from './analysis';
import { renderCpu } from './cpuRender';
import { renderExport } from './exportRender';
import { frameOf } from './geometry';
import { paramsOf } from './params';
import type { WorkerRequest, WorkerResponse } from './renderClient';

const post = (message: WorkerResponse, transfer: Transferable[] = []) => (self as unknown as { postMessage: (m: WorkerResponse, t: Transferable[]) => void }).postMessage(message, transfer);

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (req.type === 'export') {
    renderExport(req, (done) => post({ type: 'progress', id: req.id, done })).then(
      (blob) => {
        req.bitmap.close();
        post({ type: 'exported', id: req.id, blob });
      },
      (error: unknown) => post({ type: 'error', id: req.id, message: error instanceof Error ? error.message : String(error) }),
    );
    return;
  }
  try {
    const P = paramsOf(req.recipe, req.seed, req.space);
    const maps = computeMaps(req.analysis, P);
    const frame = frameOf(req.recipe.geometry, req.source.w, req.source.h);
    const pixels = renderCpu(req.source, frame, maps, P, { clipping: req.clipping, overlay: req.overlay });
    post({ type: 'preview', id: req.id, pixels, w: frame.outW, h: frame.outH }, [pixels.buffer]);
  } catch (error) {
    post({ type: 'error', id: req.id, message: error instanceof Error ? error.message : String(error) });
  }
};
