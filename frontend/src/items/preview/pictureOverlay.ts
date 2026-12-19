/**
 * @file pictureOverlay.ts
 * @description The maths of drawing on a picture the viewer fits, pans, zooms and turns: the framed `<img>`'s size at fit, the size of the picture's own pixels inside the framed `<img>` (its box less the frame, fitted to the picture's shape), where those pixels are on screen for a pan, zoom and quarter turn (the transform usePanZoom drives), and which fraction of the upright picture lies under a point on screen. Face boxes are stored as such fractions.
 * Used by: ZoomableImage (Quick Look's photo), and through it the face overlay.
 */
import type { Point, Size } from './panZoom';

/** The picture's frame: padding and border on each side of the `<img>` that are not picture pixels. There is none since the bright mat round photos went (Quick Look shows the picture alone on the dark ground); the maths keeps the term. */
export const FRAME_PX = 0;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The framed `<img>`'s box at fit: the picture (its original's size, or the loaded picture's) as large as fits `room`
 * less the frame, but never larger than one of its pixels per CSS pixel (a small picture is not blown up), plus the frame.
 */
export function fittedFrame(picture: Size, room: Size): Size | null {
  const inner = { width: room.width - FRAME_PX, height: room.height - FRAME_PX };
  if (picture.width <= 0 || picture.height <= 0 || inner.width <= 0 || inner.height <= 0) return null;
  const scale = Math.min(1, inner.width / picture.width, inner.height / picture.height);
  return { width: picture.width * scale + FRAME_PX, height: picture.height * scale + FRAME_PX };
}

/** The picture's pixels at fit: the `<img>` box less its frame, with the picture's shape (`object-contain`) inside it. */
export function fitPicture(shown: Size, natural: Size | null): Size {
  const inner = { width: Math.max(0, shown.width - FRAME_PX), height: Math.max(0, shown.height - FRAME_PX) };
  if (!natural || natural.width <= 0 || natural.height <= 0 || inner.width === 0 || inner.height === 0) return inner;
  const aspect = natural.width / natural.height;
  return inner.width / inner.height > aspect ? { width: inner.height * aspect, height: inner.height } : { width: inner.width, height: inner.width / aspect };
}

const quarterTurns = (rotation: number): number => Math.round((((rotation % 360) + 360) % 360) / 90) % 4;

/**
 * Where the picture's pixels are on screen: centred in the clipping box and moved by the pan (both in CSS px), scaled
 * by the zoom; a quarter turn swaps its sides. The picture is centred in the box at fit, so this is the transform the
 * viewer applies (`translate(pan) scale(zoom) rotate(rotation)` about the centre).
 */
export function pictureOnScreen(box: Rect, picture: Size, pan: Point, zoom: number, rotation: number): Rect {
  const sideways = quarterTurns(rotation) % 2 === 1;
  const width = (sideways ? picture.height : picture.width) * zoom;
  const height = (sideways ? picture.width : picture.height) * zoom;
  const cx = box.left + box.width / 2 + pan.x;
  const cy = box.top + box.height / 2 + pan.y;
  return { left: cx - width / 2, top: cy - height / 2, width, height };
}

/** The fraction (0..1 inside, beyond it outside) of the upright picture under a point on screen, given where the picture is (`pictureOnScreen`) and its turn. */
export function fractionAt(point: Point, onScreen: Rect, rotation: number): Point {
  if (onScreen.width <= 0 || onScreen.height <= 0) return { x: 0, y: 0 };
  const u = (point.x - onScreen.left) / onScreen.width;
  const v = (point.y - onScreen.top) / onScreen.height;
  // A clockwise quarter turn puts the picture's top left corner at the screen's top right.
  switch (quarterTurns(rotation)) {
    case 1:
      return { x: v, y: 1 - u };
    case 2:
      return { x: 1 - u, y: 1 - v };
    case 3:
      return { x: 1 - v, y: u };
    default:
      return { x: u, y: v };
  }
}

/** What a layer drawn on the picture (the face boxes) knows of the view: it is placed on the picture's pixels and moves with them. */
export interface PictureView {
  zoom: number;
  rotation: number;
  /** The fraction of the upright picture under a pointer (clientX, clientY). */
  fractionAt: (clientX: number, clientY: number) => Point;
}
