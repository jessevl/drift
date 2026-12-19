/**
 * @file useVideoStripBackfill.ts
 * @description Queues a visible video tile for the idle backfill (stripBackfill.ts) and withdraws it when the tile goes away.
 * Used by: PhotoTile, VisualMode.
 */
import { useEffect } from 'react';
import type { Item } from '@/items/types';
import { queueVideoStrip } from './stripBackfill';
import { stripOf } from './stripModel';

export function useVideoStripBackfill(item: Item, video: boolean): void {
  const missing = video && !stripOf(item.meta);
  useEffect(() => (missing ? queueVideoStrip(item) : undefined), [missing, item]);
}
