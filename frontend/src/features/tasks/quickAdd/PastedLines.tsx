/**
 * @file PastedLines.tsx
 * @description The strip under the quick-add field after several lines were pasted: the lines (the first few), "Add 5 tasks" as the one coral action (focused, so Enter adds), and Cancel. One Undo takes all of them back.
 * Used by: the quick-add field.
 */
import { useEffect, useRef } from 'react';

const SHOWN = 4;

export function PastedLines({ lines, listName, onAdd, onCancel }: { lines: readonly string[]; listName: string; onAdd: () => void; onCancel: () => void }) {
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => add.current?.focus(), []);
  return (
    <div
      role="group"
      aria-label="Pasted lines"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
        }
      }}
      className="mt-2 flex flex-col gap-2 rounded-[var(--radius-thumb)] border border-[var(--line-2)] bg-[var(--paper)] p-3"
    >
      <p className="text-xs text-[var(--ink-2)]">
        {lines.length} lines pasted, each a task in <strong className="font-semibold text-[var(--ink)]">{listName}</strong>. Dates, #lists and !priorities in a line are read.
      </p>
      <ul className="flex flex-col gap-0.5 text-sm text-[var(--ink)]">
        {lines.slice(0, SHOWN).map((line, index) => (
          <li key={`${index}:${line}`} className="truncate">
            {line}
          </li>
        ))}
        {lines.length > SHOWN ? <li className="text-[var(--ink-2)]">and {lines.length - SHOWN} more</li> : null}
      </ul>
      <div className="flex items-center gap-2">
        <button
          ref={add}
          type="button"
          onClick={onAdd}
          className="h-11 rounded-[var(--radius-tab)] bg-[var(--coral-strong)] px-4 text-sm font-semibold text-[var(--color-button-primary-text)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:h-9"
        >
          Add {lines.length} tasks
        </button>
        <button type="button" onClick={onCancel} className="h-11 rounded-[var(--radius-tab)] px-3 text-sm font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:h-9">
          Cancel
        </button>
      </div>
    </div>
  );
}
