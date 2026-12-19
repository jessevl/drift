/**
 * @file avatarTone.ts
 * @description The color and initials of a person's avatar. The color is a stable pick from their user id. This is the one place that chooses it: one of the ten named hues, hashed the same way as tags.
 *
 * Used by: Avatar.
 */
import { tagColors } from '../tagColor';

/** CSS variable references for the avatar's fill and its initials. The same user always gets the same pair. */
export function avatarTone(userId: string): { background: string; color: string } {
  return tagColors(userId);
}

/** "Mila Vos" is "MV", "mila" is "M", and nobody is "?". */
export function initialsOf(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter((part) => part !== '')
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return letters === '' ? '?' : letters;
}
