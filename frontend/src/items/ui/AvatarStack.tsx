/**
 * @file AvatarStack.tsx
 * @description A row of overlapping avatars (overlap 8 px, 2 px paper ring) with a "+N" chip for the rest. Nothing for an empty list.
 *
 * Used by: the docked bar (who has this item open), Drive rows and cards that show several people.
 */
import { Avatar, type AvatarSize } from './Avatar';

export interface StackPerson {
  user: string;
  name: string;
}

/** How many avatars show before the rest collapse into "+N". */
const STACK_LIMIT = 3;

interface AvatarStackProps {
  people: StackPerson[];
  /** Names the group for assistive technology, e.g. "People on this page". */
  label: string;
  size?: AvatarSize;
  max?: number;
  testId?: string;
}

export function AvatarStack({ people, label, size = 'md', max = STACK_LIMIT, testId }: AvatarStackProps) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  return (
    <div role="group" aria-label={`${label}: ${people.map((p) => p.name).join(', ')}`} data-testid={testId} className="flex flex-shrink-0 items-center">
      {shown.map((person, index) => (
        <Avatar key={person.user} userId={person.user} name={person.name} size={size} ringed className={index > 0 ? '-ml-2' : ''} />
      ))}
      {rest > 0 ? (
        <span
          aria-hidden="true"
          className="-ml-2 box-content flex h-6 min-w-6 flex-shrink-0 items-center justify-center rounded-full border-2 border-[var(--paper)] bg-[var(--paper-3)] px-1 text-[10px] font-semibold text-[var(--ink-2)]"
        >
          +{rest}
        </span>
      ) : null}
    </div>
  );
}
