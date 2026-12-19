/**
 * @file imageProps.ts
 * @description What an image block stores for an uploaded image: the reference and metadata from the upload queue,
 * shown at a size that fits the page (at most 896 × 1600, `limitSizes`), and the name it gets when saved to the drive.
 * Used by: the paste and drop handling, and page-editor's image block.
 */
import type { StoredImage } from '@/editor/assets';
import { limitSizes } from './limitSizes';
import type { ImageSizes } from './types';

/** The size an image is shown at by default, at most. */
export const MAX_IMAGE_DISPLAY = { width: 896, height: 1600 } as const;

/** The block props for a stored image: its reference and metadata, shown at a size that fits. */
export function imageBlockProps(stored: StoredImage): { src: string; alt: string; name: string; size: number; width: number; height: number; sizes: ImageSizes } {
  return {
    src: stored.src,
    alt: stored.alt,
    name: stored.name,
    size: stored.size,
    width: stored.width,
    height: stored.height,
    sizes: limitSizes({ width: stored.width, height: stored.height }, MAX_IMAGE_DISPLAY),
  };
}

/** The file name an image saved to the drive gets: its own, else a plain one. */
export function savedImageName(image: { src?: string; name?: string | null }): string {
  const name = (image.name ?? '').trim();
  return name !== '' ? name : 'Image.png';
}
