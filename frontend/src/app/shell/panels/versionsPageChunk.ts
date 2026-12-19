/**
 * @file versionsPageChunk.ts
 * @description The Info panel's full Versions page as a preloadable chunk: the idle warm-up fetches it and renders it once, so "All versions" opens without waiting for the download or for React to resolve a lazy component (same idea as the share dialog).
 * Used by: InfoPanel, useSurfacePreload.
 */
import { preloadable } from '@/items/preview/preloadable';
import type { Item } from '@/items/types';

export const VersionsPageLazy = preloadable<{ item: Item; onBack: () => void }>(() => import('./VersionsPage').then((m) => m.VersionsPage));

export const preloadVersionsPage = (): void => void VersionsPageLazy.preload().catch(() => undefined);
