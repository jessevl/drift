/**
 * @file hintSummary.ts
 * @description The text of the stage's status line.
 * Used by: AppStageStatus.
 */
import { formatBytes } from '@/lib/format';

/** The summary text. An open item shows only its own size; a listing its count and the folder's size; elsewhere the totals this device knows. */
export function hintSummary(input: { itemSize: number | null; count: number; hasMore: boolean; size: number }): string {
  if (input.itemSize !== null) return formatBytes(input.itemSize);
  return `${input.count}${input.hasMore ? '+' : ''} ${input.count === 1 ? 'item' : 'items'} · ${formatBytes(input.size)}`;
}
