/**
 * @file solidPicture.ts
 * @description Tells a picture that is one flat colour (a document whose embedded thumbnail is a single colour, as some .odt files carry) from a real first page, so the filmstrip shows the type's tile instead of a solid square.
 * Used by: Filmstrip.
 */

/** Whether every pixel is within a few steps of the first one (RGBA bytes, transparent pixels ignored). */
export function isUniformPixels(data: ArrayLike<number>, tolerance = 6): boolean {
  let first: [number, number, number] | null = null;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 16) continue;
    const px: [number, number, number] = [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0];
    if (!first) first = px;
    else if (Math.abs(px[0] - first[0]) > tolerance || Math.abs(px[1] - first[1]) > tolerance || Math.abs(px[2] - first[2]) > tolerance) return false;
  }
  return first !== null;
}

/** Samples a loaded image on a 16 × 16 canvas. False when it cannot be read (the picture stays). */
export function isSolidPicture(img: HTMLImageElement): boolean {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, 16, 16);
    return isUniformPixels(ctx.getImageData(0, 0, 16, 16).data);
  } catch {
    return false;
  }
}
