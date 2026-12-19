/**
 * @file TimePanel.tsx
 * @description The picker of the Time property: a time-of-day field (15-minute steps) with a Remove button, and the planned length as a short list of choices (15 minutes to 3 hours, or none). `part` shows one half: the panel's "Add time" chip and the time row under the date picker take the time, "Add duration" the length. The time is what puts the task on the Today agenda's hour gutter; the length is how tall its block is.
 *
 * Both fields go through one change callback, so the caller can apply the follow-on rules (a time needs a day).
 * Used by: the Time property of the task form and detail pane.
 */
import { useId } from 'react';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { formatDuration, formatMinutes, parseTimeWord, SNAP_MINUTES } from '@/lib/taskTime';

interface TimePanelProps {
  time: number | undefined;
  duration: number | undefined;
  onChange: (patch: { dueTime?: number | undefined; durationMinutes?: number | undefined }) => void;
  onClose: () => void;
  /** Which half to show; both in the task form's Time row. */
  part?: 'both' | 'time' | 'length';
}

const LENGTHS = [15, 30, 45, 60, 90, 120, 180] as const;

export function TimePanel({ time, duration, onChange, onClose, part = 'both' }: TimePanelProps) {
  const inputId = useId();
  const entries: MenuEntry[] = [
    ...LENGTHS.map((minutes, index): MenuEntry => ({
      id: `length-${minutes}`,
      label: formatDuration(minutes),
      checked: duration === minutes,
      ...(index === 0 ? { heading: 'Length' } : {}),
      onSelect: () => onChange({ durationMinutes: minutes }),
    })),
    { id: 'length-none', label: 'No length', divider: true, checked: duration === undefined, onSelect: () => onChange({ durationMinutes: undefined }) },
  ];
  return (
    <div className={part === 'time' ? 'w-full' : 'w-[220px]'}>
      {part === 'length' ? null : (
      <div className="flex items-center gap-2 p-2">
        <label htmlFor={inputId} className="text-[13px] text-[var(--ink-2)]">
          Time
        </label>
        <input
          id={inputId}
          type="time"
          step={SNAP_MINUTES * 60}
          value={time === undefined ? '' : formatMinutes(time)}
          onChange={(event) => {
            const minutes = parseTimeWord(event.target.value);
            if (minutes !== null) onChange({ dueTime: minutes });
          }}
          className="h-8 min-w-0 flex-1 rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-2 font-mono text-[13px] text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        />
        <button
          type="button"
          disabled={time === undefined}
          onClick={() => {
            onChange({ dueTime: undefined });
            onClose();
          }}
          className="h-8 rounded-full px-2.5 text-[13px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40"
        >
          Remove
        </button>
      </div>
      )}
      {part === 'time' ? null : <MenuList entries={entries} onDone={onClose} />}
    </div>
  );
}
