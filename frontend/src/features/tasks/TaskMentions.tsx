/**
 * @file TaskMentions.tsx
 * @description "Mentioned in" on a task's Details tab: the pages (and other documents) that mention the task with an `@` link, each opening its item. Nothing is shown while loading or when no document mentions the task.
 *
 * Used by: TaskDetailPane.
 */
import { Link2 } from '@/items/icons/lucide';
import { AppLink } from '@frameer/shell/AppLink';
import { hrefOf } from '@/items/hrefs';
import { useBacklinks } from '@/items/links/useBacklinks';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';

export function TaskMentions({ taskId, version }: { taskId: string; version: string }) {
  const mentions = useBacklinks(taskId, version, 'task');
  if (mentions === null || mentions.length === 0) return null;
  return (
    <section aria-label="Mentioned in" data-testid="task-mentions" className="flex flex-col gap-1.5">
      <p className="mt-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        Mentioned in
      </p>
      <ul className="flex flex-col gap-0.5">
        {mentions.map((item) => (
          <li key={item.id}>
            <AppLink href={hrefOf(item)} className="flex min-h-9 items-center gap-2 rounded-lg px-1 text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              <ItemGlyph item={item} size="sm" />
              <ItemName name={item.name} type={item.type} />
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
