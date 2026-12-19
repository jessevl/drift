/**
 * @file GroupCard.tsx
 * @description The cards of the Duplicates view: a group of copies of one picture (identical bytes, or the same photo in different files) with the suggested copy ringed, and a group of similar shots of one moment as a strip of thumbnails you choose from.
 * Used by: DuplicatesView.
 */
import { useState } from 'react';
import { countLabel } from '@/lib/format';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { PILL, PRIMARY } from './buttonStyles';
import { CopyTile, ShotButton } from './CopyTile';
import { momentLabel, sameTitle, shotsTitle } from './duplicatesModel';
import type { GroupView } from './useDuplicates';

interface CardProps {
  group: GroupView;
  onKeep: (group: GroupView, keepIds: readonly string[]) => void;
  onDismiss: (group: GroupView) => void;
  onExpand: (group: GroupView) => void;
}

const FRAME = 'flex flex-col gap-3.5 rounded-[18px] border border-[var(--line)] p-4';

export function GroupCard({ group, onKeep, onDismiss, onExpand }: CardProps) {
  const first = group.items[0];
  const title = group.kind === 'identical' ? `Identical · ${countLabel(group.total, 'file', 'files')}` : sameTitle(group.total);
  return (
    <section data-testid="duplicate-group" aria-label={title} className={FRAME}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
        <h2 className="m-0 text-[15px] font-semibold text-[var(--ink)]">{title}</h2>
        {first ? <span className="text-[13px] text-[var(--ink-2)]">{momentLabel(first.takenLocal || first.takenAt)}</span> : null}
        <span className="flex-1" />
        {group.kind !== 'identical' ? (
          <button type="button" onClick={() => onDismiss(group)} className={PILL}>
            Not duplicates
          </button>
        ) : null}
        {group.items.length < group.total ? (
          <button type="button" onClick={() => onExpand(group)} className={PILL}>
            Show all {group.total}
          </button>
        ) : null}
        <button type="button" onClick={() => onKeep(group, [group.suggested || (first?.id ?? '')])} className={PRIMARY}>
          Keep suggested
        </button>
      </div>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3 p-0">
        {group.items.map((item, i) => (
          <CopyTile key={item.id} item={item} facts={group.facts[i]} suggested={item.id === group.suggested} onKeep={() => onKeep(group, [item.id])} onPreview={() => useQuickLookStore.getState().openFor(group.items, item.id)} />
        ))}
      </ul>
    </section>
  );
}

export function SimilarCard({ group, onKeep, onDismiss }: Omit<CardProps, 'onExpand'>) {
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set(group.suggested ? [group.suggested] : []));
  const first = group.items[0];
  const toggle = (id: string) =>
    setKept((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const keepIds = group.items.map((i) => i.id).filter((id) => kept.has(id));
  const onlySuggested = keepIds.length === 1 && keepIds[0] === group.suggested;
  return (
    <section data-testid="similar-group" aria-label={shotsTitle(group.items)} className={FRAME}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
        <h2 className="m-0 text-[15px] font-semibold text-[var(--ink)]">{shotsTitle(group.items)}</h2>
        {first ? <span className="text-[13px] text-[var(--ink-2)]">{momentLabel(first.takenLocal || first.takenAt)}</span> : null}
      </div>
      <div role="group" aria-label="Shots to keep" className="flex gap-2 overflow-x-auto pb-1">
        {group.items.map((item, i) => (
          <ShotButton key={item.id} item={item} label={`Shot ${i + 1}, ${item.name}`} pressed={kept.has(item.id)} suggested={item.id === group.suggested} onToggle={() => toggle(item.id)} />
        ))}
      </div>
      <p className="m-0 text-[12.5px] text-[var(--ink-2)]">Press a shot to keep it or not. The rest go to the trash.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={keepIds.length === 0} onClick={() => onKeep(group, keepIds)} className={PRIMARY}>
          {onlySuggested ? 'Keep the ringed one' : `Keep ${keepIds.length} selected`}
        </button>
        <button type="button" onClick={() => onDismiss(group)} className={PILL}>
          Not similar
        </button>
      </div>
    </section>
  );
}
