/**
 * @file HomeTaskField.tsx
 * @description The quick-add field as Home's omnibox shows it once the line reads as a task: the same field as in Tasks (chips inside, suggestions under the token being typed, the "Lands in" line) with a "Task" mode chip in front. Backspace in the emptied field returns to the search field.
 *
 * Used by: the Home route, which hands it to Home through `TaskFieldContext`.
 */
import type { TaskFieldProps } from '@/lib/taskField';
import { ListPlus } from '@/items/icons/lucide';
import { QuickAdd } from './QuickAdd';

export function HomeTaskField({ seed, onExit, onAdded }: TaskFieldProps) {
  const mode = (
    <span data-testid="task-mode" className="inline-flex h-6 items-center gap-1.5 rounded-full bg-[var(--paper-3)] px-2.5 text-xs font-semibold text-[var(--ink)]">
      <ListPlus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
      Task
    </span>
  );
  return <QuickAdd seed={seed} lead={mode} autoFocus onExit={onExit} onAdded={onAdded} />;
}
