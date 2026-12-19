/**
 * @file TaskCheckbox.tsx
 * @description The round check of a task: a ring in the priority's color, filled inside when the task is done.
 * Ported from planneer@a73f6b2:frontend/src/components/ui/TaskCheckbox.tsx
 *
 * A real button with `role="checkbox"` with the ring drawn inside it. The ring uses an inline border color so editor and list CSS resets cannot hide it.
 * Used by: the task rows, the board cards, the detail pane, the task embed.
 */
import type { MouseEvent } from 'react';
import { hapticTaskComplete } from '@frameer/lib/haptics';
import type { Priority } from '../types';
import { priorityColor } from './priority';

export interface TaskCheckboxProps {
  completed: boolean;
  priority?: Priority | undefined;
  onChange: () => void;
  size?: 'sm' | 'md' | 'lg';
  /** The accessible name: the task's title. */
  label: string;
  /** The tick is playing (circle filling, check drawing) before the task is really completed. */
  completing?: boolean;
  className?: string;
}

// `box` is the button, `circle` the ring drawn inside it. In the list rows the button is the circle and an invisible ring grows
// the phone tap area to 44 px; in the detail sheet (`lg`) a coarse pointer gets a real 44 px button, pulled back with a negative
// margin so the circle keeps its place.
const SIZES = {
  sm: { box: 'h-4 w-4 max-md:before:-inset-4', circle: 'h-4 w-4', inner: 'h-2 w-2' },
  md: { box: 'h-5 w-5 max-md:before:-inset-[14px]', circle: 'h-5 w-5', inner: 'h-2.5 w-2.5' },
  lg: {
    box: 'h-[22px] w-[22px] max-md:before:-inset-[13px] [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:-m-[11px] [@media(pointer:coarse)]:before:hidden',
    circle: 'h-[22px] w-[22px]',
    inner: 'h-3 w-3',
  },
} as const;

export function TaskCheckbox({ completed, priority, onChange, size = 'md', label, completing = false, className = '' }: TaskCheckboxProps) {
  const color = priorityColor(priority);
  const onClick = (event: MouseEvent) => {
    // The row around it opens the task; a tick must not.
    event.stopPropagation();
    if (!completed) hapticTaskComplete();
    onChange();
  };

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={completed}
      aria-label={label}
      onClick={onClick}
      className={`group/check relative z-[1] before:absolute before:content-[''] flex flex-shrink-0 items-center justify-center rounded-full bg-transparent focus-visible:outline-none ${SIZES[size].box} ${className}`}
    >
      <span
        className={`relative flex flex-shrink-0 items-center justify-center rounded-full transition-transform group-hover/check:scale-110 group-focus-visible/check:ring-2 group-focus-visible/check:ring-[var(--coral-line)] group-focus-visible/check:ring-offset-1 ${SIZES[size].circle}`}
        style={{ borderWidth: 2, borderStyle: 'solid', borderColor: completing ? 'var(--state-saved)' : color }}
        data-testid="task-check-circle"
      >
        {completing ? (
          <span className="task-check-fill absolute inset-[-2px] flex items-center justify-center rounded-full" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
              <path className="task-check-mark" d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
        ) : completed ? (
          <span className={`rounded-full ${SIZES[size].inner}`} style={{ backgroundColor: color }} />
        ) : (
          // Frame 1 of the tick: hovering previews the check.
          <svg viewBox="0 0 24 24" className="h-3 w-3 opacity-0 group-hover/check:opacity-55" fill="none" stroke="var(--coral)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
    </button>
  );
}
