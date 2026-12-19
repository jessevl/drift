/**
 * @file usePreview.ts
 * @description Renders the screen proxy for the editor: on WebGL2 on the main thread when the device has float render targets (a frame per animation frame, the newest recipe wins), otherwise on the CPU reference in the render worker at a smaller size. Draws the edited picture and, when a compare view needs it, the "before" (the same framing, no adjustments), the mask overlay when asked, and keeps the histogram of the edited picture. The analysis copy follows the heal spots a moment after they settle, so a drag stays smooth.
 * Used by: the photo editor.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeMaps, type LinearImage, type Maps } from './engine/analysis';
import type { Rgba8 } from './engine/cpuRender';
import { frameOf } from './engine/geometry';
import { GpuRenderer } from './engine/gpuRender';
import { paramsOf } from './engine/params';
import { framingOnly, type Recipe } from './engine/recipe';
import { RenderClient } from './engine/renderClient';
import { cssPreviewFilter } from './cssPreview';
import { histogramOf, type Histogram } from './histogram';
import { analysisFor, pixelsOf, proxySize, type PhotoSession } from './session';

/** The CPU fallback renders a smaller proxy, so a preview takes a fraction of a second. */
const CPU_PROXY_PIXELS = 400_000;

interface PreviewOptions {
  /** Draw the "before" too (split, side by side, holding \). */
  before: boolean;
  clipping: boolean;
  /** While cropping, the whole turned and straightened picture is shown, with the crop drawn over it. */
  uncropped: boolean;
  /** Changes when the canvases are laid out again (a compare view, phone or desktop), so they are drawn again. */
  layout: string;
  /** The mask whose overlay shows, or −1. */
  overlay: number;
  /** A slider, dial or wheel is held: render small, once per frame, and the full size when it pauses or lets go. */
  interactive?: boolean;
}

/**
 * While a slider is held the GL works on a copy of the proxy with fewer pixels (the canvas is shown at its CSS size, so the picture only softens), and the full proxy is drawn when the drag pauses or ends. The GL passes run over the whole source, so a small output is not enough: the source itself has to be small. The size adapts to the device: a frame that took more than DRAG_SLOW_MS steps down a level, several quick ones step back up (never past the size the canvas shows at the screen's pixel ratio), so a laptop GPU drags at its display size and a software GL at the smallest it needs.
 */
const DRAG_LEVELS = [800_000, 450_000, 250_000, 140_000, 80_000, 45_000];
const DRAG_START = 3;
const DRAG_SLOW_MS = 28;
const DRAG_FAST_MS = 8;
/** How long the edited picture must stay put before the original is drawn behind it. */
const BEFORE_IDLE_MS = 700;
/** A held slider that stops moving for this long gets the sharp render without waiting for the release. */
const DRAG_SETTLE_MS = 200;

/** How long the heal spots must stay put before the analysis copy is made again from the healed proxy. */
const HEAL_SETTLE_MS = 150;
/** Frames larger than this (pixels) get their sharp render in bands. */
const BAND_PIXELS = 300_000;

/** The parts of the recipe the analysis maps depend on (everything before the tone pass). */
const analysisKey = (r: Recipe) => JSON.stringify([r.color.temp, r.color.tint, r.light.exposure, r.effects.dehaze, r.look]);

/** The proxy at drag size `level`, made once per photo. */
function smallOf(e: { source: Rgba8; smalls: Map<number, Rgba8> }, level: number): Rgba8 {
  const have = e.smalls.get(level);
  if (have) return have;
  const [w, h] = proxySize(e.source.w, e.source.h, DRAG_LEVELS[level] ?? 0);
  const canvas = Object.assign(document.createElement('canvas'), { width: e.source.w, height: e.source.h });
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(e.source.data), e.source.w, e.source.h), 0, 0);
  const made = pixelsOf(canvas, w, h);
  canvas.width = canvas.height = 0;
  e.smalls.set(level, made);
  return made;
}

export function usePreview(session: PhotoSession | null, recipe: Recipe, options: PreviewOptions) {
  const after = useRef<HTMLCanvasElement>(null);
  const before = useRef<HTMLCanvasElement>(null);
  const [histogram, setHistogram] = useState<Histogram | null>(null);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  const engine = useRef<{ gpu: GpuRenderer | null; cpu: RenderClient | null; source: Rgba8; smalls: Map<number, Rgba8>; onGpu: number } | null>(null);
  const mapsCache = useRef(new Map<string, { analysis: LinearImage; maps: Maps }>());
  const histogramAt = useRef(0);
  // The drag's working size: an index into DRAG_LEVELS, and how many quick frames in a row it has had.
  const dragLevel = useRef({ index: DRAG_START, quick: 0, last: 0 });
  // The recipe the edited canvas shows right now: a drag's first change paints as a CSS filter from it, before the render is done.
  const shown = useRef<Recipe | null>(null);
  // The compare mode the last frame was drawn for: switching it paints the button's answer first, then renders (see below).
  const lastMode = useRef('');
  // What each canvas holds, so a toggle that changes neither (Original, Split) draws nothing again: the picture is already there.
  const done = useRef<{ after: { view: Recipe; clipping: boolean; overlay: number; analysis: LinearImage; small: boolean; el: HTMLCanvasElement } | null; before: { framing: string; el: HTMLCanvasElement } | null }>({ after: null, before: null });
  // The analysis copy made from the healed proxy, for the spots it was made with (the newest settled ones).
  const [healed, setHealed] = useState<{ session: PhotoSession; analysis: LinearImage } | null>(null);
  const heal = recipe.heal;
  useEffect(() => {
    if (!session || heal.length === 0) return undefined;
    const timer = setTimeout(() => setHealed({ session, analysis: analysisFor(session, heal) }), HEAL_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [session, heal]);
  const analysis = !session ? null : heal.length === 0 ? session.analysis : healed?.session === session ? healed.analysis : session.analysis;

  // One renderer per opened photo.
  useEffect(() => {
    if (!session) return undefined;
    const gpu = GpuRenderer.create(document.createElement('canvas'));
    gpu?.setOutputSpace(session.space);
    let source = session.proxy;
    if (gpu) gpu.setSource(source);
    else {
      const [w, h] = proxySize(source.w, source.h, CPU_PROXY_PIXELS);
      const canvas = Object.assign(document.createElement('canvas'), { width: source.w, height: source.h });
      canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(source.data), source.w, source.h), 0, 0);
      source = pixelsOf(canvas, w, h);
      canvas.width = canvas.height = 0;
    }
    engine.current = { gpu, cpu: gpu ? null : new RenderClient(), source, smalls: new Map(), onGpu: -1 };
    shown.current = null;
    const cache = mapsCache.current;
    // The first drag's working copy is made while the picture is still, not inside the first drag step.
    const idle = window.setTimeout(() => {
      const e = engine.current;
      if (e?.gpu && e.source.w * e.source.h > (DRAG_LEVELS[DRAG_START] ?? 0) * 1.5) smallOf(e, DRAG_START);
    }, 400);
    return () => {
      clearTimeout(idle);
      engine.current?.gpu?.dispose();
      engine.current?.cpu?.dispose();
      engine.current = null;
      cache.clear();
    };
  }, [session]);

  const view = useMemo(() => (options.uncropped ? { ...recipe, geometry: { ...recipe.geometry, crop: { x: 0, y: 0, w: 1, h: 1 } } } : recipe), [recipe, options.uncropped]);
  const beforeRecipe = useMemo(() => framingOnly(view), [view]);

  useEffect(() => {
    const e = engine.current;
    if (!session || !e) return undefined;
    const base = analysis ?? session.analysis;
    let cancelled = false;
    // The edited picture and the "before" each keep their maps; anything older is dropped.
    const mapsFor = (r: Recipe, reuse = false) => {
      const key = analysisKey(r);
      const cache = mapsCache.current;
      const hit = cache.get(key);
      if (hit?.analysis === base) return hit.maps;
      // A drag on exposure or temperature keeps the tone maps of the last settled picture (they follow the sharp render), so a step costs a GL pass and no CPU pass over the analysis copy.
      if (reuse) {
        const last = [...cache.values()].pop();
        if (last?.analysis === base) return last.maps;
      }
      const maps = computeMaps(base, paramsOf(r, session.seed, session.space));
      cache.delete(key);
      if (cache.size >= 2) cache.delete(cache.keys().next().value ?? '');
      cache.set(key, { analysis: base, maps });
      return maps;
    };
    const draw = (target: HTMLCanvasElement | null, image: CanvasImageSource | ImageData, w: number, h: number) => {
      if (!target) return;
      if (target.width !== w || target.height !== h) {
        target.width = w;
        target.height = h;
      }
      // A P3 photo is shown on P3 canvases, so its colours reach a wide-gamut screen as they are.
      const ctx = target.getContext('2d', { colorSpace: session.space });
      if (image instanceof ImageData) ctx?.putImageData(image, 0, 0);
      else ctx?.drawImage(image, 0, 0);
    };
    // The GL's source for this frame: a small copy while dragging (made once per size), the proxy otherwise. -1 is the proxy.
    const sourceFor = (gpu: GpuRenderer, small: boolean): Rgba8 => {
      let level = -1;
      if (small) {
        const pixelRatio = window.devicePixelRatio || 1;
        const shown = after.current ? after.current.clientWidth * after.current.clientHeight * pixelRatio * pixelRatio : Infinity;
        // Never more than the canvas shows, and never more than the proxy has.
        let index = dragLevel.current.index;
        while (index < DRAG_LEVELS.length - 1 && (DRAG_LEVELS[index] ?? 0) > Math.max(shown, DRAG_LEVELS[DRAG_LEVELS.length - 1] ?? 0)) index++;
        dragLevel.current.index = index;
        const pixels = DRAG_LEVELS[index] ?? 0;
        if (e.source.w * e.source.h > pixels * 1.5) level = index;
      }
      let pixels = e.source;
      if (level >= 0) pixels = smallOf(e, level);
      if (e.onGpu !== level) {
        gpu.setSource(pixels);
        e.onGpu = level;
      }
      return pixels;
    };
    // A drag frame's cost steers the next frame's size.
    const learn = (ms: number) => {
      const state = dragLevel.current;
      state.last = ms;
      if (ms > DRAG_SLOW_MS && state.index < DRAG_LEVELS.length - 1) {
        state.index++;
        state.quick = 0;
      } else if (ms < DRAG_FAST_MS && state.index > 0 && ++state.quick >= 4) {
        state.index--;
        state.quick = 0;
      } else if (ms >= DRAG_FAST_MS) state.quick = 0;
    };
    const renderGpu = (gpu: GpuRenderer, r: Recipe, target: HTMLCanvasElement | null, clipping: boolean, overlay: number, small: boolean) => {
      const full = frameOf(r.geometry, e.source.w, e.source.h);
      const src = sourceFor(gpu, small);
      const frame = src === e.source ? full : frameOf(r.geometry, src.w, src.h);
      const P = paramsOf(r, session.seed, session.space);
      gpu.render(frame, mapsFor(r, small), P, { toCanvas: true, clipping, overlay });
      draw(target, gpu.canvas, frame.outW, frame.outH);
      // The caller lays the stage out from the full frame's shape, so a small drag render never moves anything.
      return full;
    };
    // The original is drawn once per framing, and ahead of the click while the picture is still, so "Original" only has to show it.
    const framing = `${session.seed}|${JSON.stringify(beforeRecipe.geometry)}|${options.layout}`;
    const drawBefore = (gpu: GpuRenderer) => {
      const d = done.current.before;
      if (!before.current || (d && d.framing === framing && d.el === before.current)) return;
      renderGpu(gpu, beforeRecipe, before.current, false, -1, false);
      done.current.before = { framing, el: before.current };
    };
    // The sharp picture of a big frame is rendered in horizontal bands, a few milliseconds of GL work per task, into a canvas that is not on screen, and shown in one copy at the end: the small render stays up meanwhile and a software GL (a full render is 300 ms there) never holds the thread.
    let bandTimer = 0;
    const renderBanded = (gpu: GpuRenderer) => {
      const full = frameOf(view.geometry, e.source.w, e.source.h);
      const W = full.outW;
      const H = full.outH;
      sourceFor(gpu, false);
      const P = paramsOf(view, session.seed, session.space);
      const maps = mapsFor(view, false);
      const off = Object.assign(document.createElement('canvas'), { width: W, height: H });
      const ctx = off.getContext('2d', { colorSpace: session.space });
      const clipping = options.clipping;
      const overlay = options.overlay;
      let y = 0;
      let rows = 32;
      let sized = false;
      const step = () => {
        if (cancelled || !ctx) return;
        const sliceStart = performance.now();
        while (y < H) {
          const h = Math.min(rows, H - y);
          const t = performance.now();
          const px = gpu.render(full, maps, P, { out: { x: 0, y, w: W, h }, clipping, overlay });
          if (px) ctx.putImageData(new ImageData(new Uint8ClampedArray(px.buffer as ArrayBuffer, px.byteOffset, px.byteLength), W, h, { colorSpace: session.space }), 0, y);
          y += h;
          if (!sized) {
            // The first band says what the device can do in about 28 ms; the rest keep that height (one size, so the GL's targets are made once).
            rows = Math.max(32, Math.min(H, Math.round((h * 28) / Math.max(performance.now() - t, 1))));
            sized = true;
          }
          if (y < H && performance.now() - sliceStart > 28) {
            bandTimer = window.setTimeout(step, 0);
            return;
          }
        }
        draw(after.current, off, W, H);
        done.current.after = { view, clipping, overlay, analysis: base, small: false, el: after.current as HTMLCanvasElement };
        shown.current = view;
        if (after.current) after.current.style.filter = '';
        setSize([W, H]);
        if (after.current) {
          histogramAt.current = performance.now();
          setHistogram(histogramOf(after.current));
        }
      };
      step();
    };
    const render = (small = false) => {
      if (cancelled) return;
      if (e.gpu) {
        const started = performance.now();
        if (options.before) drawBefore(e.gpu);
        const d = done.current.after;
        const same = d && d.view === view && d.clipping === options.clipping && d.overlay === options.overlay && d.analysis === base && d.small === small && d.el === after.current;
        if (!same && !small && after.current && e.source.w * e.source.h > BAND_PIXELS) {
          renderBanded(e.gpu);
          return;
        }
        if (!same) {
          const frame = renderGpu(e.gpu, view, after.current, options.clipping, options.overlay, small);
          if (small) learn(performance.now() - started);
          if (after.current) done.current.after = { view, clipping: options.clipping, overlay: options.overlay, analysis: base, small, el: after.current };
          setSize([frame.outW, frame.outH]);
        }
        shown.current = view;
        if (after.current) after.current.style.filter = '';
      } else if (e.cpu) {
        const cpu = e.cpu;
        const run = async () => {
          if (options.before) {
            const b = await cpu.preview({ source: e.source, recipe: beforeRecipe, seed: session.seed, analysis: session.analysis, clipping: false, overlay: -1, space: session.space });
            if (b && !cancelled) draw(before.current, b, b.width, b.height);
          }
          const image = await cpu.preview({ source: e.source, recipe: view, seed: session.seed, analysis: base, clipping: options.clipping, overlay: options.overlay, space: session.space });
          if (!image || cancelled) return;
          draw(after.current, image, image.width, image.height);
          shown.current = view;
          if (after.current) after.current.style.filter = '';
          setSize([image.width, image.height]);
        };
        run().catch(() => undefined);
      }
      const now = performance.now();
      if (after.current && now - histogramAt.current > (small ? 240 : 120)) {
        histogramAt.current = now;
        setHistogram(histogramOf(after.current));
      }
    };
    // A click on Split or Compare must answer at once. The two renders are the slow part (on a software GL a second or more), so the frame that shows the pressed button is painted first and the renders run in the task after it. Slider drags keep the one-frame path.
    const modeKey = `${options.before}|${options.layout}`;
    const modeChanged = lastMode.current !== '' && lastMode.current !== modeKey;
    lastMode.current = modeKey;
    // The picture on screen turns towards the new recipe at once, whatever the render takes.
    if (!modeChanged && shown.current && after.current && !options.clipping && options.overlay < 0) after.current.style.filter = cssPreviewFilter(shown.current, view);
    let timer = 0;
    let settle = 0;
    let idle = 0;
    let frame2 = 0;
    const small = !!options.interactive && !!e.gpu && !modeChanged;
    const frameId = requestAnimationFrame(() => {
      // Only a drag renders inside the frame (it is the answer). Anything else lets this frame paint first (the pressed tab, the crop frame, the original), and renders after it.
      if (modeChanged || !small) {
        // Two frames, then the task after them: the pressed button and what it opens are painted (and measured) before the render holds the thread.
        frame2 = requestAnimationFrame(() => {
          timer = window.setTimeout(() => {
            render();
          // Once the picture is still, the original is made ready for the next click on it.
            if (e.gpu && !options.before) idle = window.setTimeout(() => !cancelled && e.gpu && drawBefore(e.gpu), BEFORE_IDLE_MS);
          }, 0);
        });
      } else {
        render(small);
        // Held but still: the sharp picture arrives without the release.
        // Only where the small frame was quick: a full one on a slow GL would hold the next move up, so there it waits for the release.
        if (small && dragLevel.current.last < DRAG_FAST_MS) settle = window.setTimeout(() => render(), DRAG_SETTLE_MS);
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(frame2);
      clearTimeout(timer);
      clearTimeout(bandTimer);
      clearTimeout(settle);
      clearTimeout(idle);
    };
  }, [session, view, beforeRecipe, analysis, options.before, options.clipping, options.layout, options.overlay, options.interactive]);

  return { after, before, histogram, size };
}
