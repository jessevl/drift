/**
 * @file SmartCountChip.tsx
 * @description The "6 matches" chip of a smart folder row or tile (coral-soft), read from the counts store; nothing until the count is known.
 * Used by: the Drive table, list and tiles.
 */
import { useSmartCountsStore } from '@/stores/smartCountsStore';

export function SmartCountChip({ id }: { id: string }) {
  const count = useSmartCountsStore((s) => s.counts[id]);
  if (!count) return null;
  const text = count.capped ? '999+ matches' : count.total === 1 ? '1 match' : `${count.total} matches`;
  return (
    <span data-testid="smart-matches" className="flex-none rounded-full bg-[var(--coral-soft)] px-2 py-0.5 text-xs font-medium text-[var(--coral-ink)]">
      {text}
    </span>
  );
}
