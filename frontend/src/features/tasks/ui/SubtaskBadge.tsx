/**
 * @file SubtaskBadge.tsx
 * @description The subtask progress of a task as quiet metadata: a stack icon and "1/3".
 * Ported from planneer@a73f6b2:frontend/src/components/ui/SubtaskBadge.tsx
 *
 * Plain muted metadata, like the other row details.
 * Used by: the task rows and board cards.
 */
import { ListChecks } from '@/items/icons/lucide';

interface SubtaskBadgeProps {
  total: number;
  completed: number;
  className?: string;
}

export function SubtaskBadge({ total, completed, className = '' }: SubtaskBadgeProps) {
  if (total === 0) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-[12.5px] text-[var(--ink-2)] ${className}`} title={`${completed} of ${total} subtasks done`}>
      <ListChecks className="h-[13px] w-[13px] text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
      <span className="tabular-nums">
        {completed}/{total}
      </span>
    </span>
  );
}
