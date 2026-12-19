/**
 * @file preloadPictures.ts
 * @description Fetches the clay pictures chunk ahead of the first picture, on idle: a page that opens empty shows template cards the moment it mounts, and the chunk was fetched only then.
 * Used by: PageView.
 */

export function preloadPictures(): void {
  // Offline before the service worker has it, the download fails; the picture's own load tries again and draws nothing.
  import('./Pictures').catch(() => undefined);
}
