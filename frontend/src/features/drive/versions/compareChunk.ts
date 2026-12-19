/**
 * @file compareChunk.ts
 * @description The version comparison's lazy chunk (the merge view) and a way to fetch it ahead, so "Compare" opens in the same frame instead of after a download and React's 300 ms hold-back of a first lazy reveal.
 * Used by: VersionsTab, the idle preload of the shell.
 */
import { preloadable } from '@/items/preview/preloadable';

export const VersionCompareLazy = preloadable(() => import('./VersionCompare').then((m) => m.default));

export const preloadVersionCompare = (): void => void VersionCompareLazy.preload().catch(() => undefined);
