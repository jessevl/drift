/**
 * @file LazyPictures.tsx
 * @description The clay pictures for features to place: each is a sized box that loads its canvas (and the clay kit) as a lazy chunk and shows nothing until then. The box is decoration, hidden from assistive technology; what a picture shows is said in text beside it.
 * Used by: Home (the greeting desk), Home's sync pill (the boat), the upload tray (the paper boats), every empty state through the app's EmptyPictures, the template cards of Pages, Whiteboards and Bases, a video tile without a thumbnail, the Focus screen (the cabin), the whiteboard (the dots), What's new, the shortcuts the error screen (the moments), and the drop target and a section opening.
 */
import { lazy, useMemo, type ComponentType, type CSSProperties, type MutableRefObject } from 'react';
import { PictureBox } from '@frameer/clay/PictureBox';
import type { BoardPointer } from './boardDots';
import type { EmptyScene, SectionScene } from './emptyScenes';
import type { Moment } from './moments';
import type { HomeDeskModel } from './homeDesk';

type PicturesModule = typeof import('./Pictures');

/** Draws nothing: what a picture is when its chunk could not be downloaded. */
const NoPicture = (): null => null;

/**
 * One canvas of the pictures chunk as a lazy component. A failed download (offline before the service worker has the chunk)
 * gives an empty box instead of throwing to the nearest error boundary: a picture is decoration, and its failure took the
 * whole view down to the error screen, whose own picture then failed too. A box that failed stays empty until a reload.
 */
function picture<P extends object>(pick: (module: PicturesModule) => ComponentType<P>): ComponentType<P> {
  const none: ComponentType<P> = NoPicture;
  return lazy(() => import('./Pictures').then((module) => ({ default: pick(module) }), () => ({ default: none })));
}

const Desk = picture((m) => m.DeskCanvas);
const Paper = picture((m) => m.PaperBoatCanvas);
const Empty = picture((m) => m.EmptyCanvas);
const Template = picture((m) => m.TemplateObjectCanvas);
const Reel = picture((m) => m.ReelCanvas);
const Cabin = picture((m) => m.CabinCanvas);
const Dots = picture((m) => m.BoardDotsCanvas);
const MomentLazy = picture((m) => m.MomentCanvas);
const DropLazy = picture((m) => m.DropBoxCanvas);
const BreathingLazy = picture((m) => m.BreathingCanvas);

/** Home's desk: the day's room, from `model`; `typedAt` holds the time of the omnibox's last key, for the laptop. */
export function GreetingDesk({ model, typedAt, className }: { model: HomeDeskModel; typedAt?: MutableRefObject<number>; className?: string }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <Desk model={model} typedAt={typedAt} />
    </PictureBox>
  );
}

/** A paper boat for an upload's progress line; `seed` keeps neighbouring boats out of step. */
export function PaperBoat({ seed, className, style }: { seed: number; className?: string; style?: CSSProperties }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`} style={style}>
      <Paper seed={seed} />
    </PictureBox>
  );
}

/** An empty state's clay picture, filling its slot. */
export function EmptyPicture({ scene }: { scene: EmptyScene }) {
  return (
    <PictureBox as="span" className="block h-full w-full">
      <Empty scene={scene} />
    </PictureBox>
  );
}

/** A template's clay object on its card: `set` is whose templates, `id` the template's own (an unknown one draws the set's blank); `below` px at the bottom stay clear for the words. */
export function TemplateObject({ set, id, below, className }: { set: 'bases' | 'pages' | 'boards'; id: string; below?: number; className?: string }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <Template set={set} id={id} below={below} />
    </PictureBox>
  );
}

/** The film reel a video shows while it has no thumbnail. */
export function VideoReel({ className }: { className?: string }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <Reel />
    </PictureBox>
  );
}

/** The Focus Cabin beside the timer: `left` is the share of the session still to go. */
export function FocusCabin({ left, onBreak, className }: { left: number; onBreak: boolean; className?: string }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <Cabin left={left} onBreak={onBreak} />
    </PictureBox>
  );
}

/** The whiteboard's dot grid under the board: it moves with the view and comes up around the pointer while `live`. */
export function BoardDots({ view, zoom, pointer, live, className }: { view: { scrollX: number; scrollY: number }; zoom: number; pointer: MutableRefObject<BoardPointer | null>; live: boolean; className?: string }) {
  const board = useMemo(() => ({ scrollX: view.scrollX, scrollY: view.scrollY, zoom }), [view.scrollX, view.scrollY, zoom]);
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <Dots view={board} pointer={pointer} live={live} />
    </PictureBox>
  );
}

/** A small moment as a clay object: the What's new parcel, the shortcut keycaps, the cup of an error. */
export function MomentPicture({ moment, className }: { moment: Moment; className?: string }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <MomentLazy moment={moment} />
    </PictureBox>
  );
}

/** Drive's open box under the drop target, with files falling in. */
export function DropBox({ className }: { className?: string }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <DropLazy />
    </PictureBox>
  );
}

/** A section's object breathing while the section opens. */
export function OpeningPicture({ scene, className }: { scene: SectionScene; className?: string }) {
  return (
    <PictureBox as="span" className={`block ${className ?? ""}`}>
      <BreathingLazy scene={scene} />
    </PictureBox>
  );
}
