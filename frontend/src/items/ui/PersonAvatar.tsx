/**
 * @file PersonAvatar.tsx
 * @description The avatar of a person known by id: the name comes from the workspace's people, then from the entry's own name, so "You" never turns into a "Y" and a known person is never a "?".
 *
 * Used by: Activity rows, the side panel's activity and versions, the base history tab.
 */
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { Avatar, type AvatarSize } from './Avatar';

interface PersonAvatarProps {
  userId: string;
  /** The name the entry carries (activity entries do), used while the people list has no name for the id. */
  name?: string;
  size?: AvatarSize;
  className?: string;
}

export function PersonAvatar({ userId, name = '', size = 'md', className }: PersonAvatarProps) {
  const known = usePeopleStore(selectPersonName(userId));
  return <Avatar userId={userId} name={known !== 'Someone' ? known : name} size={size} className={className} />;
}
