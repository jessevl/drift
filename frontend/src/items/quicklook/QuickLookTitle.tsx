/**
 * @file QuickLookTitle.tsx
 * @description A file name that, when it does not fit, loses the middle and keeps its extension ("Car insurance poli….pdf"), so the kind of file stays readable on a phone. The whole name is the tooltip.
 * Used by: QuickLookHeader.
 */
import type { ItemType } from '@/generated/itemTypes';
import { displayName } from '@/items/registry';

export function QuickLookTitle({ name, type, className = '' }: { name: string; type: ItemType; className?: string }) {
  const { text, ext } = displayName(name, type, 'drive');
  return (
    <span title={`${text}${ext}`} className={`flex min-w-0 ${className}`}>
      <span className="min-w-0 truncate">{text}</span>
      {ext === '' ? null : <span className="flex-none">{ext}</span>}
    </span>
  );
}
