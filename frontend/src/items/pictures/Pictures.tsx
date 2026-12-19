/**
 * @file Pictures.tsx
 * @description The clay pictures as canvases: the greeting desk, the boats and the empty states. This module and the clay kit load as one lazy chunk through LazyPictures, so the entry chunk stays as it is.
 * Used by: LazyPictures.
 */
import { useCallback, useRef, useState, type MutableRefObject, type PointerEvent } from 'react';
import { phaseOf } from '@frameer/clay/clay';
import { ClayCanvas, type ClayDraw } from '@frameer/clay/ClayCanvas';
import { drawBoardDots, type BoardPointer, type BoardView } from './boardDots';
import { drawCabin } from './cabin';
import { boatFor, drawBoat, drawPaperBoat, type SyncState } from './boat';
import { deskEvents, drawHomeDesk, EVENT_MS, type DeskEvent, type DeskLive, type HomeDeskModel } from './homeDesk';
import { drawBreathing, drawDropBox, drawEmpty, drawReel } from './empties';
import { drawMoment, type Moment } from './moments';
import type { EmptyScene, SectionScene } from './emptyScenes';
import { readWateredOn, thirstOf, writeWateredOn } from './plantWatering';
import { drawTemplateObject } from './templateObjects';
import { shownThirst, WATER_MS } from './wallPlant';
import { getTodayISO } from '@/lib/dateUtils';

const hourNow = () => {
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
};

type Spot = { x: number; y: number; r: number } | null;

/** Home's desk: the day's room; it follows the pointer, types with the omnibox, switches its lamp on a press and waters the wall plant on one. */
export function DeskCanvas({ model, typedAt }: { model: HomeDeskModel; typedAt?: MutableRefObject<number> }) {
  // The hand, the keys, the lamp and the plant, kept between frames; the model the desk last showed, and the cards moving since.
  const live = useRef<DeskLive>({ pointer: null, typedAt: 0, aim: 0, lampFlip: false, plant: { thirst: 0, from: 0, wateredAt: 0 } });
  // The day the plant was last watered on this device, read once; a watering repaints even a still (reduced motion) desk.
  const [wateredOn, setWateredOn] = useState(() => readWateredOn(getTodayISO()));
  const [waterings, setWaterings] = useState(0);
  const plantSpot = useRef<Spot>(null);
  const shown = useRef(model);
  const events = useRef<DeskEvent[]>([]);
  const lamp = useRef<Spot>(null);
  // The compiler memoizes this on the model; the refs are read when a frame is drawn.
  const draw: ClayDraw = (ctx, f) => {
    if (shown.current !== model) {
      events.current = [...events.current.filter((e) => f.now - e.at < EVENT_MS * 2), ...deskEvents(shown.current, model, f.now)];
      shown.current = model;
    }
    live.current.typedAt = typedAt?.current ?? 0;
    live.current.plant.thirst = thirstOf(wateredOn, getTodayISO());
    const out = drawHomeDesk(ctx, f.w, f.h, f.pal, new Date(), model, live.current, events.current, f.now, f.t, f.reduced);
    lamp.current = out.lamp;
    plantSpot.current = out.plant;
    return out.moving;
  };
  const at = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const on = (spot: Spot) => (spot ? Math.hypot(x - spot.x, y - spot.y) < spot.r : false);
    return { x: x / box.width, y: y / box.height, onLamp: on(lamp.current), onPlant: on(plantSpot.current) };
  };
  const water = () => {
    const plant = live.current.plant;
    const now = performance.now();
    if (plant.wateredAt > 0 && now - plant.wateredAt < WATER_MS) return;
    // The leaves lift from where they hang now.
    plant.from = shownThirst(plant, now, false);
    plant.wateredAt = now;
    const today = getTodayISO();
    writeWateredOn(today);
    setWateredOn(today);
    setWaterings((n) => n + 1);
  };
  return (
    <span
      className="block h-full w-full"
      onPointerMove={(event) => {
        const p = at(event);
        live.current.pointer = { x: p.x, y: p.y };
        event.currentTarget.style.cursor = p.onLamp || p.onPlant ? 'pointer' : '';
      }}
      onPointerLeave={() => {
        live.current.pointer = null;
      }}
      // The lamp switches and the plant is watered on a press; the picture is decoration, so these are small delights, not controls.
      onPointerUp={(event) => {
        const p = at(event);
        if (p.onPlant) water();
        else if (p.onLamp) live.current.lampFlip = !live.current.lampFlip;
      }}
    >
      <ClayCanvas draw={draw} live version={waterings} />
    </span>
  );
}

/** The boat beside the sync line: under sail while changes go up, moored offline, a lantern at night. */
export function BoatCanvas({ state }: { state: SyncState }) {
  const draw = useCallback<ClayDraw>(
    (ctx, f) => {
      const k = Math.min(f.w / 2.9, f.h / 1.9);
      drawBoat(ctx, f.w * 0.5, f.h * 0.78, k, boatFor(state, phaseOf(hourNow())), f.t, f.pal);
    },
    [state],
  );
  return <ClayCanvas draw={draw} live={state === 'syncing' || state === 'pending'} />;
}

/** A paper boat riding the end of an upload's progress line; it bobs while the file sends. */
export function PaperBoatCanvas({ seed }: { seed: number }) {
  const draw = useCallback<ClayDraw>((ctx, f) => drawPaperBoat(ctx, f.w / 2, f.h * 0.82, Math.min(f.w / 3.6, f.h / 2.2), f.t, f.pal, seed), [seed]);
  return <ClayCanvas draw={draw} live />;
}

/** An empty state's picture: the section's object, waiting for its first thing. */
export function EmptyCanvas({ scene }: { scene: EmptyScene }) {
  const draw = useCallback<ClayDraw>((ctx, f) => drawEmpty(ctx, f.w, f.h, f.pal, scene, f.t), [scene]);
  return <ClayCanvas draw={draw} live={scene === 'tasks'} />;
}

/** A template's object filling its card (Pages, Whiteboards, Bases); `below` px at the bottom are left to the card's words, though its shadow may fall there. */
export function TemplateObjectCanvas({ set, id, below = 0 }: { set: 'bases' | 'pages' | 'boards'; id: string; below?: number }) {
  const draw = useCallback<ClayDraw>((ctx, f) => drawTemplateObject(ctx, f.w, Math.max(0, f.h - below), f.pal, set, id, f.t), [set, id, below]);
  return <ClayCanvas draw={draw} />;
}

/** The film reel on a video that has no thumbnail yet. */
export function ReelCanvas() {
  const draw = useCallback<ClayDraw>((ctx, f) => drawReel(ctx, f.w, f.h, f.pal, f.t), []);
  return <ClayCanvas draw={draw} />;
}

/** The Focus Cabin: its candle burns down with the time left; the rain and the flame run while the screen is open. */
export function CabinCanvas({ left, onBreak }: { left: number; onBreak: boolean }) {
  const draw = useCallback<ClayDraw>((ctx, f) => drawCabin(ctx, f.w, f.h, f.t, f.pal, { left, onBreak }), [left, onBreak]);
  // The cabin is a room to look into, not an object to touch, and it has its own rain.
  return <ClayCanvas draw={draw} live alive={false} />;
}

/** The whiteboard's dots, following the board's view; the pointer is read from a ref so moving it never re-renders. */
export function BoardDotsCanvas({ view, pointer, live }: { view: BoardView; pointer: MutableRefObject<BoardPointer | null>; live: boolean }) {
  // The compiler memoizes this on the view; the pointer is read when a frame is drawn.
  const draw: ClayDraw = (ctx, f) => drawBoardDots(ctx, f.w, f.h, f.pal, view, pointer.current, f.now, f.reduced);
  return <ClayCanvas draw={draw} live={live} alive={false} />;
}

/** A moment's object: the parcel of What's new, the keycaps of the shortcuts, the cup of an error. */
export function MomentCanvas({ moment }: { moment: Moment }) {
  const draw = useCallback<ClayDraw>((ctx, f) => drawMoment(ctx, f.w, f.h, f.pal, moment, f.t), [moment]);
  return <ClayCanvas draw={draw} live={moment !== 'cup'} />;
}

/** Drive's open box under the drop target, with files falling in. */
export function DropBoxCanvas() {
  const draw = useCallback<ClayDraw>((ctx, f) => drawDropBox(ctx, f.w, f.h, f.pal, f.t), []);
  return <ClayCanvas draw={draw} live alive={false} />;
}

/** A section's object, breathing while the section opens. */
export function BreathingCanvas({ scene }: { scene: SectionScene }) {
  const draw = useCallback<ClayDraw>((ctx, f) => drawBreathing(ctx, f.w, f.h, f.pal, scene, f.t), [scene]);
  return <ClayCanvas draw={draw} live alive={false} />;
}
