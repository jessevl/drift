/**
 * @file InfoTags.tsx
 * @description The Tags property of the Info panel: the item's tags as removable chips and a dashed "Add tag" chip that opens TagPicker's find-or-create inline. While typing, tags that contain the text are listed with their hue dot and use count (the match in bold) and "Create" comes last; before typing, the recent tags show as dashed chips, one click to add. Arrow keys move through the list, Enter adds the highlighted tag (or the typed one), Escape closes.
 * Used by: InfoPanel.
 */
import { useId, useMemo, useRef, useState } from 'react';
import { Plus } from '@/items/icons/lucide';
import { addTag, removeTag } from '@/items/actions/operations';
import type { Item } from '@/items/types';
import { TagBadge, TagDot } from '@/items/ui/TagBadge';
import { useItemsStore } from '@/stores/itemsStore';
import { Property } from './infoParts';
import { canCreateTag, matchTags, recentTags, tagUsage } from './tagSuggest';

const DASHED = 'inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-[var(--line-2)] px-2 text-xs text-[var(--ink-2)] outline-none hover:border-[var(--coral-line)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** The field and its suggestions; mounted only while a tag is being added, so the workspace's tags are counted only then. */
function TagField({ item, onDone }: { item: Item; onDone: () => void }) {
  const byId = useItemsStore((s) => s.byId);
  const usage = useMemo(() => tagUsage(Object.values(byId)), [byId]);
  const have = item.tags ?? [];
  const [draft, setDraft] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const typed = draft.trim();
  const matches = typed === '' ? [] : matchTags(usage, typed, have);
  const creatable = canCreateTag(usage, typed, have);
  // Options in order: the matches, then Create.
  const options = [...matches.map((match) => match.tag), ...(creatable ? [typed] : [])];
  const current = Math.min(active, Math.max(options.length - 1, 0));

  // Set once a tag is added or the field is cancelled, so the blur that follows does not add the typed text again.
  const settled = useRef(false);
  const add = (tag: string) => {
    const name = tag.trim();
    settled.current = true;
    if (name !== '') void addTag([item], name);
    setDraft('');
    setActive(0);
  };

  return (
    <div className="relative flex w-full min-w-0 flex-col gap-1.5">
      <input
        autoFocus
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        {...(options.length > 0 ? { 'aria-activedescendant': `${listId}-${current}` } : {})}
        value={draft}
        maxLength={40}
        aria-label="New tag"
        placeholder="Find or create a tag"
        onChange={(event) => {
          setDraft(event.target.value);
          setActive(0);
        }}
        onBlur={() => {
          if (!settled.current && typed !== '') void addTag([item], typed);
          onDone();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (typed === '') onDone();
            else {
              add(options[current] ?? typed);
              onDone();
            }
          } else if (event.key === 'Escape') {
            event.preventDefault();
            settled.current = true;
            setDraft('');
            onDone();
          } else if (event.key === 'ArrowDown' && options.length > 0) {
            event.preventDefault();
            setActive((current + 1) % options.length);
          } else if (event.key === 'ArrowUp' && options.length > 0) {
            event.preventDefault();
            setActive((current - 1 + options.length) % options.length);
          }
        }}
        className="h-8 w-full min-w-0 rounded-[10px] border border-[var(--coral-line)] bg-[var(--paper)] px-2.5 text-[13px] text-[var(--ink)] shadow-[0_0_0_3px_var(--coral-soft)] outline-none placeholder:text-[var(--ink-3)]"
      />
      {options.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Tag suggestions"
          className="absolute left-0 right-0 top-full z-20 mt-1 flex flex-col rounded-[13px] border border-[var(--line-2)] bg-[var(--paper)] p-1 text-left shadow-[var(--shadow-float)]"
        >
          {matches.map((match, index) => (
            // onMouseDown keeps the focus in the field, so the click lands before the blur closes the list.
            <li
              key={match.tag}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === current}
              onMouseDown={(event) => {
                event.preventDefault();
                add(match.tag);
                onDone();
              }}
              className={`flex h-8 cursor-pointer items-center gap-2 rounded-[9px] px-2 text-[13px] text-[var(--ink)] ${index === current ? 'bg-[var(--hover)]' : ''}`}
            >
              <TagDot tag={match.tag} />
              <span className="min-w-0 flex-1 truncate">
                {match.parts[0]}
                <b className="font-semibold">{match.parts[1]}</b>
                {match.parts[2]}
              </span>
              <span className="text-xs text-[var(--ink-2)]">{match.count}</span>
            </li>
          ))}
          {creatable ? (
            <li
              id={`${listId}-${matches.length}`}
              role="option"
              aria-selected={matches.length === current}
              onMouseDown={(event) => {
                event.preventDefault();
                add(typed);
                onDone();
              }}
              className={`flex h-8 cursor-pointer items-center gap-2 rounded-[9px] px-2 text-[13px] text-[var(--ink-2)] ${matches.length === current ? 'bg-[var(--hover)]' : ''} ${matches.length > 0 ? 'mt-1 border-t border-[var(--line)] rounded-t-none' : ''}`}
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
              <span className="truncate">Create “{typed}”</span>
            </li>
          ) : null}
        </ul>
      ) : null}
      {typed === '' ? <RecentTags item={item} usage={usage} onPick={(tag) => { add(tag); onDone(); }} /> : null}
    </div>
  );
}

function RecentTags({ item, usage, onPick }: { item: Item; usage: ReturnType<typeof tagUsage>; onPick: (tag: string) => void }) {
  const recent = recentTags(usage, item.tags ?? []);
  if (recent.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1" aria-label="Recent tags">
      {recent.map((tag) => (
        <button key={tag} type="button" aria-label={`Add tag ${tag}`} onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(tag)} className={DASHED}>
          + {tag}
        </button>
      ))}
    </div>
  );
}

export function InfoTags({ item }: { item: Item }) {
  const [adding, setAdding] = useState(false);
  const tags = item.tags ?? [];

  return (
    <Property line="tag" label="Tags">
      {tags.map((tag) => (
        <TagBadge key={tag} tag={tag} onRemove={() => void removeTag([item], tag)} />
      ))}
      {adding ? (
        <TagField item={item} onDone={() => setAdding(false)} />
      ) : (
        <button type="button" aria-label="Add tag" onClick={() => setAdding(true)} className={DASHED}>
          <Plus className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
          Add tag
        </button>
      )}
    </Property>
  );
}
