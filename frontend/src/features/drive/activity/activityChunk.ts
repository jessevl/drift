/**
 * @file activityChunk.ts
 * @description The Activity page's lazy chunk and a way to fetch it ahead (idle, or when the pointer reaches the pane's Activity link), so the page opens without a download or a first-lazy hold-back.
 * Used by: RouteViews, the idle preload of the shell.
 */
import { preloadable } from '@/items/preview/preloadable';

export const ActivityViewLazy = preloadable(() => import('./ActivityView').then((m) => m.ActivityView));

export const preloadActivityView = (): void => void ActivityViewLazy.preload().catch(() => undefined);
