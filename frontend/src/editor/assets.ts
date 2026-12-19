/**
 * @file assets.ts
 * @description How the editor handles inline assets: images are referenced as `asset:<sha256>` in the document, stored through the upload queue, and shown through `resolveAssetUrl`. Plain http(s) links (an embedded image URL) pass through untouched.
 * Based on planneer@a73f6b2:frontend/src/lib/imageUtils.ts (validation, alt text) and plugins/yoopta/image/ui/ImageRender.tsx (the URL handling)
 *
 * The bytes are stored as they are and hashed, the document gets its reference at once, and the server makes the smaller
 * variants. Nothing in the document changes when an upload finishes.
 * Used by: the image block, the editor's paste and drop handling, the cover picker.
 */
import { useEffect, useState } from 'react';
import { ASSET_PREFIX, addAsset, resolveAssetUrl, type AssetVariant } from '@/sync/uploadQueue';

/** MIME types the image block accepts. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

/** The largest file the editor takes (the server's blob limit is far above this). */
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

const SHA_PATTERN = /^[0-9a-f]{64}$/;

/** The hash in an `asset:<sha>` reference, or null for anything else. */
export function assetSha(src: string | null | undefined): string | null {
  if (!src?.startsWith(ASSET_PREFIX)) return null;
  const sha = src.slice(ASSET_PREFIX.length);
  return SHA_PATTERN.test(sha) ? sha : null;
}

/** Whether a file is an image the image block can show. */
export function isImageFile(file: Blob): boolean {
  return (IMAGE_TYPES as readonly string[]).includes(file.type);
}

/** Alt text from a file name: no extension, separators as spaces. */
export function altFromFilename(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Why a file cannot be taken, or null when it can. */
export function validateAssetFile(file: File): string | null {
  if (!isImageFile(file)) return 'Use a JPG, PNG, GIF or WebP image.';
  if (file.size > MAX_ASSET_BYTES) return `The file is larger than ${MAX_ASSET_BYTES / 1024 / 1024} MB.`;
  return null;
}

/** The natural size of an image file. */
export async function readImageSize(file: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    } catch {
      // Fall through to an <img>, which reads formats the bitmap decoder refuses.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new window.Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error('The image could not be read.'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** What an image block stores about an uploaded image. */
export interface StoredImage {
  src: string;
  alt: string;
  name: string;
  size: number;
  width: number;
  height: number;
}

/** Queues an image for upload and describes it for the image block. The reference is valid at once, online or not. */
export async function storeImage(file: File): Promise<StoredImage> {
  const problem = validateAssetFile(file);
  if (problem) throw new Error(problem);
  const [{ width, height }, src] = await Promise.all([readImageSize(file), addAsset(file)]);
  return { src, alt: altFromFilename(file.name), name: file.name, size: file.size, width, height };
}

/** The variant worth fetching for an image shown this many CSS pixels wide, or none for the original. */
export function variantForWidth(cssWidth: number, pixelRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio): AssetVariant | undefined {
  const pixels = cssWidth * pixelRatio;
  if (pixels <= 480) return 'm';
  if (pixels <= 1200) return 'l';
  return undefined;
}

/**
 * The URL to show for an image or file source. An `asset:` reference resolves through the upload queue (a local blob
 * URL while the bytes wait for upload, then the server URL with a token); other sources are used as they are.
 * Null while resolving, and when the asset is not available (offline and never opened on this device).
 */
export function useAssetUrl(src: string | null | undefined, variant?: AssetVariant): string | null {
  const sha = assetSha(src);
  const [resolved, setResolved] = useState<{ key: string; url: string | null } | null>(null);
  const key = sha ? `${sha}:${variant ?? ''}` : '';

  useEffect(() => {
    if (!sha) return;
    let cancelled = false;
    void resolveAssetUrl(sha, variant).then((url) => {
      if (!cancelled) setResolved({ key: `${sha}:${variant ?? ''}`, url });
    });
    return () => {
      cancelled = true;
    };
  }, [sha, variant]);

  if (!sha) return src ?? null;
  return resolved?.key === key ? resolved.url : null;
}
