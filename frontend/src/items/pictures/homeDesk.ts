/**
 * @file homeDesk.ts
 * @description Home's desk: the room that tells the day. The window shows the hour over the sea (and the sync boat out on it), the clock the time, the pinboard a card for each task due today; the laptop shows what you last worked on and types along with you, the journal lies open once today's page is written, the tray takes a sheet for every task done, and What's new leaves a parcel on the sill. When a task is done its card flies from the board to the tray; a new one is pinned up. The lamp turns its head toward the pointer, and a click on it switches it. On a plank left of the window a small plant droops when it has not been watered for a few days; a click on it waters it.
 *
 * Used by: Pictures (the Home greeting's desk).
 */
import { Clay, phaseOf, type ClayPalette, type Point3 } from '@frameer/clay/clay';
import type { SyncState } from './boat';
import { deskProps, PROPS } from './desk';
import { drawJournal, drawLamp, drawLampGlow, drawLampPool, drawLaptop, drawParcel, drawTray, trayTop, TYPING_MS } from './deskThings';
import { BOARD_CARDS, cardAt, drawClock, drawCurtain, drawPinboard, drawWindow, paperCard } from './deskWall';
import type { SectionScene } from './emptyScenes';
import { drawFallenLeaf, drawWallPlant, type PlantLive } from './wallPlant';

/** What the desk shows of the day. */
export interface HomeDeskModel {
  /** Open tasks due today, and open ones from before today: a card each on the board. */
  due: number;
  overdue: number;
  /** Tasks done today: a sheet each in the tray. */
  done: number;
  /** Today's journal page is written, and the streak of days. */
  journal: boolean;
  streak: number;
  /** What the laptop shows: the kind of the item you last worked on. */
  work: SectionScene | null;
  /** A release not yet read on this device: the parcel on the sill. */
  news: boolean;
  sync: SyncState;
}

export const QUIET_DESK: HomeDeskModel = { due: 0, overdue: 0, done: 0, journal: false, streak: 0, work: null, news: false, sync: 'synced' };

/** What the hand and the keyboard are doing, and how thirsty the plant is, kept by the canvas between frames. */
export interface DeskLive {
  /** The pointer over the picture, 0 to 1 across and down, or null. */
  pointer: { x: number; y: number } | null;
  /** `performance.now()` of the last key typed in the omnibox. */
  typedAt: number;
  /** The lamp's head, eased toward the pointer. */
  aim: number;
  /** A click on the lamp switches it against the hour. */
  lampFlip: boolean;
  plant: PlantLive;
}

/** A card pinned up, or one carried from the board to the tray. */
export interface DeskEvent {
  kind: 'pinned' | 'done';
  /** The board place the card left (for a done one). */
  slot: number;
  at: number;
}

export const EVENT_MS = 900;

const cardsOf = (m: HomeDeskModel) => Math.min(BOARD_CARDS, m.due + m.overdue);

/** The events between two models: a card flies to the tray for each task done (up to three, one after another), one is pinned up when the board gains. */
export function deskEvents(before: HomeDeskModel, after: HomeDeskModel, at: number): DeskEvent[] {
  const events: DeskEvent[] = [];
  const done = Math.min(3, Math.max(0, after.done - before.done));
  const left = cardsOf(before);
  for (let i = 0; i < done; i++) events.push({ kind: 'done', slot: Math.max(0, left - 1 - i), at: at + i * 260 });
  if (after.due + after.overdue > before.due + before.overdue && cardsOf(after) > 0) events.push({ kind: 'pinned', slot: cardsOf(after) - 1, at });
  return events;
}

const ease = (k: number) => 1 - (1 - k) * (1 - k);

/** Draws the desk to fill w x h; returns whether something is still moving, and where the lamp's shade and the plant are for a click. */
export function drawHomeDesk(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pal: ClayPalette,
  date: Date,
  model: HomeDeskModel,
  live: DeskLive,
  events: readonly DeskEvent[],
  now: number,
  t: number,
  reduced: boolean,
): { moving: boolean; lamp: { x: number; y: number; r: number }; plant: { x: number; y: number; r: number } } {
  const phase = phaseOf(date.getHours());
  // The curtain rod's end is about 2.97 units above the origin and the desk's front corner 1.05 below; across, the desk and the board reach 1.85 either side. Centred both ways.
  const s = Math.min(w / 3.85, h / 4.28);
  const K = new Clay(ctx, w * 0.5, h * 0.5 + 0.96 * s, s, pal);
  const night = phase === 'night';
  const lateNight = night && (date.getHours() >= 23 || date.getHours() < 5);
  const target = live.pointer ? Math.max(-1, Math.min(1, (live.pointer.x - 0.5) * 2.4)) : 0;
  live.aim = reduced ? target : live.aim + (target - live.aim) * 0.14;
  let moving = Math.abs(target - live.aim) > 0.01;
  const lampOn = (phase === 'evening' || night) !== live.lampFlip;
  const progress = (e: DeskEvent) => (reduced ? 1 : Math.max(0, Math.min(1, (now - e.at) / EVENT_MS)));
  const flying = events.filter((e) => e.kind === 'done' && progress(e) < 1);
  const pinned = events.find((e) => e.kind === 'pinned' && progress(e) < 1);
  if (flying.length > 0 || pinned) moving = true;

  K.shadow(0, 0, 0, 1.9, 0.12);
  drawWindow(K, phase, model.sync, t);
  drawCurtain(K, t);
  if (model.news) drawParcel(K);
  drawClock(K, date);
  drawPinboard(K, cardsOf(model), Math.min(model.overdue, BOARD_CARDS), pinned ? ease(progress(pinned)) : 1);
  const plant = drawWallPlant(K, live.plant, now, t, reduced);
  if (plant.moving) moving = true;

  // The desk top, with a little grain.
  const G = pal.g;
  K.box(-1.25, -0.8, 0, 2.5, 1.6, 0.14, G[4]);
  for (const y of [-0.55, -0.05, 0.5]) K.line([-1.2, y, 0.141], [1.2, y + 0.04, 0.141], G[5], 0.6);
  drawFallenLeaf(K, live.plant, now, reduced);
  if (lampOn) drawLampPool(K, live.aim, night);

  // Back left: the weekday's prop (the laptop has its own place), or books late at night.
  const [daily, , weekday] = deskProps(phase, date);
  const back = lateNight ? 'books' : weekday === 'laptop' ? daily : weekday;
  PROPS[back](K, -0.92, -0.48, t, { steam: false });
  const typing = live.typedAt > 0 && now - live.typedAt < TYPING_MS ? ((now - live.typedAt) / TYPING_MS) * 0.6 + 0.35 : null;
  if (typing !== null) moving = true;
  drawLaptop(K, model.work, typing === null ? null : Math.min(1, typing), lampOn || night, t);
  // Front left: a mug, still steaming while the day is young; a candle late at night.
  if (lateNight) PROPS.candle(K, -0.82, 0.4, t, { steam: false });
  else PROPS.mug(K, -0.82, 0.4, t, { steam: phase !== 'night' });
  const lamp = drawLamp(K, live.aim, lampOn);
  drawJournal(K, model.journal, model.streak);
  drawTray(K, model.done - flying.length);
  // Cards on their way to the tray, in an arc, settling as they land.
  for (const e of flying) {
    const k = ease(progress(e));
    const from = cardAt(e.slot);
    const to = trayTop(model.done);
    const at: Point3 = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k + Math.sin(k * Math.PI) * 0.35];
    ctx.globalAlpha = k > 0.85 ? (1 - k) / 0.15 : 1;
    paperCard(K, at[0], at[1], at[2], (1 - k) * 0.03);
    ctx.globalAlpha = 1;
  }
  if (lampOn) drawLampGlow(K, live.aim, night);
  return { moving, lamp, plant: { x: plant.x, y: plant.y, r: plant.r } };
}
