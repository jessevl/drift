/**
 * @file CopyTile.tsx
 * @description One copy in a duplicate group: the picture (with a coral ring and a "Suggested" tag on the copy the server suggests), its name, facts line, what else is worth knowing about it, and "Keep this one". In a similar group it is a thumbnail you press to choose which shots to keep.
 * Used by: GroupCard, SimilarCard.
 */
import type { PhotoFacts } from '@/api/browseApi';
import { Thumb } from '@/items/children/Thumb';
import { hasThumb } from '@/items/children/thumbSizes';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import type { Item } from '@/items/types';
import { useItemById } from '@/items/useItemById';
import { PILL } from './buttonStyles';
import { aspectRatioOf, copyExtra, copyFacts } from './duplicatesModel';

const RING = 'outline outline-[2.5px] outline-offset-2 outline-[var(--coral)]';

function Picture({ item, suggested, onPreview }: { item: Item; suggested: boolean; onPreview: () => void }) {
  return (
    // The picture opens Quick Look over the group's copies, so they can be compared before one is kept.
    <button
      type="button"
      onClick={onPreview}
      aria-label={`Preview ${item.name}`}
      data-testid="duplicate-preview"
      className={`relative block w-full cursor-zoom-in overflow-hidden rounded-[var(--radius-thumb)] border-0 bg-[var(--paper-3)] p-0 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${suggested ? RING : ''}`}
      style={{ aspectRatio: aspectRatioOf(item) }}
    >
      {hasThumb(item) ? <Thumb item={item} size="m" /> : <ItemGlyph item={item} size="lg" />}
      {suggested ? <span className="absolute left-2 top-2 rounded-full bg-[var(--coral)] px-[9px] py-0.5 text-[11.5px] font-semibold text-white">Suggested</span> : null}
    </button>
  );
}

export function CopyTile({ item, facts, suggested, onKeep, onPreview }: { item: Item; facts: PhotoFacts | undefined; suggested: boolean; onKeep: () => void; onPreview: () => void }) {
  const extra = copyExtra(facts);
  // The folder the copy lives in, so equal copies can be told apart ("keep this one" is informed).
  const folder = useItemById(item.parent || null);
  return (
    <li data-testid="duplicate-copy" data-suggested={suggested} className="flex flex-col gap-2">
      <Picture item={item} suggested={suggested} onPreview={onPreview} />
      <span className="flex flex-col gap-px text-[12.5px]">
        <span title={item.name} className="line-clamp-2 text-[13px] font-medium text-[var(--ink)] [overflow-wrap:anywhere]">
          <ItemName name={item.name} type={item.type} context="drive" />
        </span>
        {folder ? (
          <span data-testid="duplicate-folder" title={folder.name} className="truncate text-[var(--ink-2)]">
            {`In ${folder.name}`}
          </span>
        ) : null}
        <span className="tabular-nums text-[var(--ink-2)]">{copyFacts(item)}</span>
        {extra ? <span className="text-[var(--ink-2)]">{extra}</span> : null}
      </span>
      <button type="button" onClick={onKeep} aria-label={`Keep ${item.name}, trash the other copies`} className={`${PILL} !h-7 self-start !text-[12.5px] mt-auto`}>
        Keep this one
      </button>
    </li>
  );
}

/** A shot of the Similar tab: a thumbnail that is pressed to keep it (the suggested one starts pressed). */
export function ShotButton({ item, label, pressed, suggested, onToggle }: { item: Item; label: string; pressed: boolean; suggested: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={`${label}${suggested ? ', suggested' : ''}`}
      onClick={onToggle}
      data-testid="similar-shot"
      data-pressed={pressed}
      className={`relative h-[112px] w-[150px] flex-none overflow-hidden rounded-[var(--radius-thumb)] bg-[var(--paper-3)] p-0 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${pressed ? RING : 'opacity-70'}`}
    >
      {hasThumb(item) ? <Thumb item={item} size="m" /> : <ItemGlyph item={item} size="lg" />}
      {suggested ? <span className="absolute left-2 top-2 rounded-full bg-[var(--coral)] px-[9px] py-0.5 text-[11.5px] font-semibold text-white">Suggested</span> : null}
    </button>
  );
}
