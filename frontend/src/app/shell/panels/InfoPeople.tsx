/**
 * @file InfoPeople.tsx
 * @description The People row of the Info panel: the avatars of who made and who last changed the item, one line naming them ("You and Mila"; when and by whom is in the Modified and Created rows below, so nothing repeats), and a Manage link that opens the share dialog. Drift shares by link and by workspace membership, so there are no per-person roles to list.
 * Used by: InfoPanel.
 */
import type { Item } from '@/items/types';
import { AvatarStack } from '@/items/ui/AvatarStack';
import { peopleOf } from '@/items/children/rowPeople';
import { useAuthStore } from '@/stores/authStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { peopleLine } from './infoModel';
import { ROW_LINK } from './infoStyles';

export function InfoPeople({ item }: { item: Item }) {
  const names = usePeopleStore((s) => s.names);
  const me = useAuthStore((s) => s.user?.id);
  const people = peopleOf(item).map((id) => ({ user: id, name: names[id] ?? 'Someone' }));
  if (people.length === 0) return null;
  const line = peopleLine(people.map((person) => (person.user === me ? 'You' : person.name)));

  return (
    <div className="flex items-center gap-3 rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] px-3 py-2.5" data-testid="info-people">
      <AvatarStack people={people} label="People on this item" />
      <div className="min-w-0 flex-1 text-[13px] leading-[18px]">
        <p className="truncate text-[var(--ink)]">{line}</p>
      </div>
      <button type="button" onClick={() => useShareDialogStore.getState().open(item)} className={ROW_LINK}>
        Manage
      </button>
    </div>
  );
}
