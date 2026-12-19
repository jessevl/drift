/**
 * @file photoEditorChunk.ts
 * @description The photo editor's lazy chunk and a way to fetch it ahead: Quick Look fetches it while a photo it can edit is shown, so E opens the editor in the same frame instead of waiting for the chunk.
 * Used by: EditorHost, QuickLook.
 */
import { preloadable } from '../preview/preloadable';

/** The photo editor and its render engine load only when a photo is edited (or when Quick Look warms them). */
export const PhotoEditorLazy = preloadable(() => import('./photo/PhotoEditor').then((m) => m.default));

export const preloadPhotoEditor = (): void => void PhotoEditorLazy.preload().catch(() => undefined);
