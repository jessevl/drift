/**
 * @file rowParts.tsx
 * @description The pieces the richer table row adds to the plain ones in parts.tsx: the inline thumbnail (or the glyph) at the start of a name, the people column (who made and who last changed an item, as overlapping avatars), the "who · when" text of the Modified column, and the star, share and more actions that fade in when the pointer or the keyboard is on a row.
 *
 * Thumbnails reuse the listing's `thumbs` and the batched token store, so a row costs no request of its own. The actions fade over `--dur-quick`; reduced motion makes the fade instant.
 * Used by: TableMode.
 */
import { useState } from 'react';
import { Share2, Star } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { Avatar } from '@/items/ui/Avatar';
import { editedByLine, editorOf } from '@/items/ui/editedByLine';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { relativeTime } from '@/lib/format';
import type { PanelAnchor } from '@/items/ui/anchor';
import { shownName, type NameContext } from '@/items/registry';
import { RowMenuButton } from './parts';
import { peopleOf } from './rowPeople';
import { Thumb } from './Thumb';
import { hasPicture } from './thumbSizes';

/** A media file shows its picture at the start of its row; everything else keeps its glyph. */
export function RowThumb({ item }: { item: Item }) {
  const [failed, setFailed] = useState(false);
  // The glyph is 28 px and the picture 32: the glyph sits centred in the same 32 px slot so every name starts at one x.
  if (!hasPicture(item) || failed) {
    return (
      <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center">
        <ItemGlyph item={item} />
      </span>
    );
  }
  return (
    <span aria-hidden="true" data-testid="row-thumb" className="relative block h-8 w-8 flex-shrink-0 overflow-hidden rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper-3)]">
      <Thumb item={item} size="s" onFail={() => setFailed(true)} />
    </span>
  );
}

function Person({ userId, index }: { userId: string; index: number }) {
  const name = usePeopleStore(selectPersonName(userId));
  return <Avatar userId={userId} name={name} size="lg" ringed label={name} className={index > 0 ? '-ml-2' : ''} />;
}

export function PeopleCell({ item }: { item: Item }) {
  const people = peopleOf(item);
  if (people.length === 0) return <span className="text-[12.5px] text-[var(--ink-2)]">—</span>;
  return (
    <div className="flex items-center">
      {people.slice(0, 3).map((id, index) => (
        <Person key={id} userId={id} index={index} />
      ))}
    </div>
  );
}

/** "12 min ago · Mila": when it changed and who changed it. */
export function ModifiedText({ item, now }: { item: Item; now: number }) {
  const editor = editorOf(item);
  const name = usePeopleStore(selectPersonName(editor));
  if (item.type === 'smart') return <span>Live</span>;
  return (
    <span data-testid="item-time" className="truncate">
      {editor === '' ? relativeTime(item.updated, now) : editedByLine(name, item.updated, now)}
    </span>
  );
}

const ACTION =
  'flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--active)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

interface RowActionsProps {
  item: Item;
  starred: boolean;
  onStar: () => void;
  onShare: () => void;
  onMenu: (anchor: PanelAnchor) => void;
  /** Where the row is shown: Drive's file views name native items with their extension, the other views without. */
  context?: NameContext;
}

/** Star, share and more. Hidden until the row is hovered or focused, but always in the tab order. */
export function RowActions({ item, starred, onStar, onShare, onMenu, context = 'drive' }: RowActionsProps) {
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const name = shownName(item.name, item.type, context);
  return (
    <div role="gridcell" className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity duration-[var(--dur-quick)] focus-within:opacity-100 group-hover/item:opacity-100">
      <button
        type="button"
        aria-label={`${starred ? 'Unstar' : 'Star'} ${name}`}
        aria-pressed={starred}
        onClick={(event) => {
          stop(event);
          onStar();
        }}
        onDoubleClick={stop}
        className={ACTION}
      >
        <Star className={`h-4 w-4 ${starred ? 'fill-[var(--coral)] text-[var(--coral)]' : ''}`} strokeWidth={1.7} aria-hidden="true" />
      </button>
      {item.system === '' ? (
        <button
          type="button"
          aria-label={`Share ${name}`}
          onClick={(event) => {
            stop(event);
            onShare();
          }}
          onDoubleClick={stop}
          className={ACTION}
        >
          <Share2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}
      <RowMenuButton item={item} onOpen={onMenu} className="!h-7 !w-7" context={context} />
    </div>
  );
}
