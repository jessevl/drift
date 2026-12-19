/**
 * @file model3dLimits.ts
 * @description The size limits of the 3D viewer, kept pure so they can be tested without WebGL: how many triangles a binary or ASCII STL holds (read from its header or estimated from its size), and the caps on file size and triangle count.
 * Used by: Model3dViewer, the STL worker.
 */

/** STL and 3MF files larger than this are not parsed. */
export const MAX_MODEL_BYTES = 100 << 20;
/** More triangles than this are refused: the browser would stall drawing them. */
export const MAX_TRIANGLES = 5_000_000;

/** An STL's triangle count: exact for binary files (the count in the header must match the size), estimated for ASCII text (about 250 bytes a facet). */
export function stlTriangleCount(buffer: ArrayBuffer): number {
  if (buffer.byteLength >= 84) {
    const count = new DataView(buffer).getUint32(80, true);
    if (84 + count * 50 === buffer.byteLength) return count;
  }
  return Math.ceil(buffer.byteLength / 250);
}

/** Whether a file may be parsed at all. */
export function withinLimits(bytes: number, triangles: number): boolean {
  return bytes <= MAX_MODEL_BYTES && triangles <= MAX_TRIANGLES;
}
