/**
 * @file Avatar.tsx
 * @description A person's avatar: initials on a stable color picked from their user id, or a quiet person glyph (never a question mark) when the name is not known. Decorative by default (the name is read next to it); pass `label` where it stands alone.
 *
 * Used by: AvatarStack, the Drive table's people column, "edited by" lines.
 */
import { User } from '@/items/icons/lucide';
import { avatarTone, initialsOf } from './avatarTone';

export type AvatarSize = 'sm' | 'md' | 'lg';

const SIZES: Record<AvatarSize, string> = { sm: 'h-5 w-5 text-[9.5px]', md: 'h-6 w-6 text-[10px]', lg: 'h-7 w-7 text-[11px]' };

interface AvatarProps {
  userId: string;
  name: string;
  size?: AvatarSize;
  /** A 2 px ring in the paper color, so overlapping avatars stay apart. */
  ringed?: boolean;
  /** Makes the avatar an image with this accessible name. */
  label?: string;
  className?: string;
}

export function Avatar({ userId, name, size = 'md', ringed = false, label, className = '' }: AvatarProps) {
  const tone = avatarTone(userId);
  const unknown = name === '' || name === 'Someone';
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      data-avatar=""
      title={unknown ? undefined : name}
      style={unknown ? undefined : { background: tone.background, color: tone.color }}
      className={`flex flex-shrink-0 items-center justify-center rounded-full font-semibold ${SIZES[size]} ${unknown ? 'bg-[var(--paper-3)] text-[var(--ink-2)]' : ''} ${ringed ? 'border-2 border-[var(--paper)] box-content' : ''} ${className}`}
    >
      {unknown ? <User className="h-[60%] w-[60%]" strokeWidth={1.8} aria-hidden="true" /> : initialsOf(name)}
    </span>
  );
}
