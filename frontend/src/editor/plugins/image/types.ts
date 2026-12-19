/**
 * @file types.ts
 * @description The stored props of an image block. An uploaded image is an `asset:<sha256>` reference with its natural size, name and byte size; `sizes` is the size it is shown at.
 * Forked from @yoopta/image
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/image/types.ts
 */
export type ImageSizes = {
  width: number | string;
  height: number | string;
};

export type ImageElementProps = {
  /** `asset:<sha256>` for an uploaded image, or an http(s) URL for an embedded one. */
  src?: string | null;
  alt?: string | null;
  srcSet?: string | null;
  bgColor?: string | null;
  fit?: 'contain' | 'cover' | 'fill' | null;
  /** The size the image is shown at; the user resizes it. */
  sizes?: ImageSizes;
  /** The image's natural size (uploaded images only). */
  width?: number | null;
  height?: number | null;
  /** The file's name and size in bytes (uploaded images only). */
  name?: string | null;
  size?: number | null;
  nodeType?: 'void';
};
