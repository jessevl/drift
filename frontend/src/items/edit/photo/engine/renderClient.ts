/**
 * @file renderClient.ts
 * @description The main thread's side of the render worker: one worker per editor (or paste queue), requests matched to answers by id, export progress, and the newest preview winning over older ones.
 * Used by: the photo editor (save, CPU previews) and the paste-edits queue.
 */
import type { LinearImage } from './analysis';
import type { PictureSpace } from './color';
import type { Rgba8 } from './cpuRender';
import type { Recipe } from './recipe';

export type WorkerRequest =
  | { type: 'export'; id: number; bitmap: ImageBitmap; recipe: Recipe; seed: number; analysis: LinearImage; mime: string; space: PictureSpace; icc: Uint8Array | null }
  | { type: 'preview'; id: number; source: Rgba8; recipe: Recipe; seed: number; analysis: LinearImage; clipping: boolean; overlay: number; space: PictureSpace };

export type WorkerResponse =
  | { type: 'exported'; id: number; blob: Blob }
  | { type: 'preview'; id: number; pixels: Uint8ClampedArray; w: number; h: number }
  | { type: 'progress'; id: number; done: number }
  | { type: 'error'; id: number; message: string };

interface Pending {
  resolve: (r: WorkerResponse) => void;
  reject: (e: Error) => void;
  onProgress?: (done: number) => void;
}

export class RenderClient {
  private worker: Worker | null = null;
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  private latestPreview = 0;

  private get w(): Worker {
    if (!this.worker) {
      const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        const p = this.pending.get(msg.id);
        if (!p) return;
        if (msg.type === 'progress') {
          p.onProgress?.(msg.done);
          return;
        }
        this.pending.delete(msg.id);
        if (msg.type === 'error') p.reject(new Error(msg.message));
        else p.resolve(msg);
      };
      worker.onerror = (event) => {
        for (const p of this.pending.values()) p.reject(new Error(event.message || 'The render failed'));
        this.pending.clear();
      };
      this.worker = worker;
    }
    return this.worker;
  }

  private send(req: WorkerRequest, transfer: Transferable[], onProgress?: (done: number) => void): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject, onProgress });
      this.w.postMessage(req, transfer);
    });
  }

  /** Renders and encodes the full-size picture. The bitmap is handed over to the worker (and closed there). */
  async export(input: Omit<Extract<WorkerRequest, { type: 'export' }>, 'type' | 'id'>, onProgress?: (done: number) => void): Promise<Blob> {
    const res = await this.send({ type: 'export', id: this.next++, ...input }, [input.bitmap], onProgress);
    if (res.type !== 'exported') throw new Error('Unexpected answer from the render worker');
    return res.blob;
  }

  /** A CPU preview; resolves null when a newer preview was asked for in the meantime. */
  async preview(input: Omit<Extract<WorkerRequest, { type: 'preview' }>, 'type' | 'id'>): Promise<ImageData | null> {
    const id = this.next++;
    this.latestPreview = id;
    const res = await this.send({ type: 'preview', id, ...input }, []);
    if (res.type !== 'preview' || id !== this.latestPreview) return null;
    return new ImageData(new Uint8ClampedArray(res.pixels), res.w, res.h, { colorSpace: input.space });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error('The editor closed'));
    this.pending.clear();
  }
}
