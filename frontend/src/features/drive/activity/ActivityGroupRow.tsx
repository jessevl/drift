/**
 * @file ActivityGroupRow.tsx
 * @description One burst of the Activity view: the person's avatar, the sentence ("You added 3 pages to Renovation"), the time, up to four thumbnails of what was touched (the picture when the item is synced and has one, else its glyph) and an Undo link where the action can be put back (an add is moved to the trash; a delete is restored). A row whose undo ran reads "Undone".
 *
 * Used by: ActivityView.
 */
import { useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { restoreItem, trashItem } from '@/api/itemsApi';
import { AppLink } from '@frameer/shell/AppLink';
import { describeActivity } from '@/items/activityText';
import { ITEM_TYPES, type ItemType } from '@/generated/itemTypes';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { shownName } from '@/items/registry';
import { Thumb } from '@/items/children/Thumb';
import { hasPicture } from '@/items/children/thumbSizes';
import { useItemById } from '@/items/useItemById';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { relativeTime } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { useItemsStore } from '@/stores/itemsStore';
import type { ActivityGroup, ActivityThumb } from '@/stores/selectors/activityGroups';

const isItemType = (value: string): value is ItemType => (ITEM_TYPES as readonly string[]).includes(value);

function ThumbTile({ thumb }: { thumb: ActivityThumb }) {
  const item = useItemById(thumb.itemId);
  const type: ItemType = isItemType(thumb.type) ? thumb.type : 'file';
  return (
    <span title={shownName(thumb.name, type)} className="relative flex h-[42px] w-14 flex-shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper-2)]" data-testid="activity-thumb">
      {item && hasPicture(item) ? <Thumb item={item} size="s" /> : <ItemGlyph item={{ type, name: thumb.name, mime: '' }} size="sm" />}
    </span>
  );
}

/** Runs the undo plan of a group; true when every item went back. */
async function runUndo(group: ActivityGroup): Promise<boolean> {
  const plan = group.undo;
  if (!plan) return false;
  const results = await Promise.allSettled(plan.ids.map((id) => (plan.kind === 'trash' ? trashItem(id) : restoreItem(id))));
  const failed = results.filter((result) => result.status === 'rejected').length;
  if (failed > 0) {
    toastError(failed === results.length ? 'Could not undo that' : 'Could not undo all of it');
    return failed < results.length;
  }
  toastSuccess('Undone');
  return true;
}

export function ActivityGroupRow({ group }: { group: ActivityGroup }) {
  const me = useAuthStore((s) => s.user?.id);
  const target = useItemsStore((s) => (group.merged.item ? s.byId[group.merged.item] : undefined));
  const [state, setState] = useState<'idle' | 'busy' | 'undone'>('idle');
  const yours = group.actor === me;
  const burst = group.count > 1;
  const sentence = describeActivity(group.merged, (burst || group.action.startsWith('task_')) && target ? target.name : '');
  const body = (
    <>
      <b className="font-medium">{yours ? 'You' : group.actorName || 'Someone'}</b> {sentence}
    </>
  );

  const undo = async () => {
    setState('busy');
    const done = await runUndo(group);
    setState(done ? 'undone' : 'idle');
  };

  return (
    <li className="flex gap-3 border-b border-[var(--line)] px-3 py-3 text-[13.5px] last:border-b-0" data-testid="activity-row">
      <PersonAvatar userId={group.actor} name={group.actorName} size="lg" className="mt-0.5 !h-8 !w-8 !text-[12px]" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-baseline gap-3">
          {target && group.action !== 'deleted' ? (
            <AppLink href={hrefOf(target)} className="min-w-0 flex-1 truncate rounded text-[var(--ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              {body}
            </AppLink>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{body}</span>
          )}
          <span className="flex-none text-[12.5px] text-[var(--ink-2)]">{relativeTime(group.created)}</span>
        </div>
        {group.thumbs.length > 0 || group.undo ? (
          <div className="flex items-center gap-2">
            {group.thumbs.map((thumb) => (
              <ThumbTile key={thumb.key} thumb={thumb} />
            ))}
            {group.count > group.thumbs.length ? <span className="text-xs text-[var(--ink-2)]">+{group.count - group.thumbs.length}</span> : null}
            {group.undo ? (
              state === 'undone' ? (
                <span className="ml-auto text-[12.5px] text-[var(--ink-2)]">Undone</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void undo()}
                  disabled={state === 'busy'}
                  className="ml-auto rounded-full px-1.5 text-[12.5px] font-semibold text-[var(--coral-ink)] underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                >
                  Undo
                </button>
              )
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
