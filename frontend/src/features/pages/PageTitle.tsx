/**
 * @file PageTitle.tsx
 * @description The one title of a page: the icon bare in front of the name (a custom Lucide icon in the item's hue, an emoji, or the slate page line icon when there is none, so the slot is always there to click) and the name as a large editable heading. Nothing sits above the title: Add cover and Icon and color live in the page's "..." menu. The heading is the file's name without its extension (`.dpage`, or `.dpages` once the page has subpages; neither is shown), so renaming here renames the file and the other way round; while it is typed the draft shows in the breadcrumb and the tree (`draftNameStore`), and Enter (which then moves the caret into the body) or blur saves it.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageDetailView.tsx and PageHero.tsx
 *
 * Used by: PageBody.
 */
import { FOCUS_BODY_EVENT } from '@/editor/focusBodyEvent';
import { useEffect, useRef, useState } from 'react';
import { LucideIcon } from '@frameer/components';
import { isLucideName } from '@/items/glyphKinds';
import { strokeOf } from '@frameer/lib/hues';
import { LineIcon } from '@frameer/icons/LineIcon';
import { pageFileName } from '@/items/pageFolders';
import { baseName } from '@/items/registry';
import type { Item } from '@/items/types';
import { TitleIconButton } from '@/items/ui/ItemTitle';
import { useDraftNameStore } from '@/stores/draftNameStore';
import { useItemsStore } from '@/stores/itemsStore';
import { isRenamingOn, useRenameStore } from '@/stores/renameStore';
import { toastInfo } from '@frameer/components';
import { childKey } from '@/stores/selectors/tree';
import { takeTitleKeys, typeIntoSelected } from '@/lib/titleKeyHold';
import { freeTitle, titleToFileName } from './titleFileName';

/** The icon's box, at the cap height of the 40 px title. */
const ICON_SIZE = 30;

/** The icon drawn bare, no card and no tile: the item's own Lucide icon or emoji in its hue, else the slate page line icon. */
function TitleIcon({ item }: { item: Item }) {
  const hue = strokeOf(item.color);
  if (item.icon && isLucideName(item.icon)) return <LucideIcon name={item.icon} size={ICON_SIZE} style={{ color: hue ?? 'var(--ink-2)' }} />;
  if (item.icon) {
    return (
      <span aria-hidden="true" className="flex items-center justify-center leading-none" style={{ width: ICON_SIZE, height: ICON_SIZE, fontSize: ICON_SIZE - 4 }}>
        {item.icon}
      </span>
    );
  }
  return <LineIcon name="pages" size={ICON_SIZE} style={hue ? { color: hue } : undefined} className={hue ? '' : 'text-[var(--ink-2)]'} />;
}

/** The title edits the base name; the extension follows the page: `.dpages` once it has subpages, `.dpage` before. */
function TitleField({ item, subpages }: { item: Item; subpages: boolean }) {
  const name = baseName(item);
  const [draft, setDraft] = useState(name);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // The Rename action (menu, F2) asks for this item's name: the title is its text field, so focus and select it.
  const renameRequested = useRenameStore(isRenamingOn(item.id, 'stage'));
  useEffect(() => {
    if (!renameRequested) return;
    useRenameStore.getState().stop();
    input.current?.focus();
    input.current?.select();
    // A new page's name may have been typed before the title was there ("+", Enter, the name at once): it goes in now, in order.
    // They go in as typing does (an input event the field's onChange takes), so the draft and the breadcrumb follow as usual.
    const keys = takeTitleKeys();
    const field = input.current;
    if (keys.length > 0 && field) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, typeIntoSelected(keys));
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, [renameRequested]);

  // The draft shows in the breadcrumb and the tree while it is typed; it is gone once saved, and when the title unmounts.
  const publish = (text: string) => {
    if (text.trim() === '') useDraftNameStore.getState().clear(item.id);
    else useDraftNameStore.getState().set(item.id, pageFileName(text.trim(), subpages));
  };
  useEffect(() => () => useDraftNameStore.getState().clear(item.id), [item.id]);

  const commit = () => {
    setEditing(false);
    useDraftNameStore.getState().clear(item.id);
    if (!titleToFileName(draft) || draft.trim() === name) return;
    // A name another page of the folder has is suffixed, with a quiet note: the typed title is never swapped for another one.
    const { byId, childIds } = useItemsStore.getState();
    const others = (childIds[childKey(item.parent)] ?? []).filter((id) => id !== item.id).map((id) => byId[id]?.name ?? '');
    const free = freeTitle(draft, others);
    if (free !== draft.trim()) {
      setDraft(free);
      toastInfo(`“${draft.trim()}” is taken in this folder, so this page is “${free}”.`);
    }
    const next = titleToFileName(free);
    if (next) void useItemsStore.getState().renameItem(item.id, next);
  };

  // The title shows and edits the base name only; the extension follows the page and is not shown.
  const value = editing ? draft : name;
  const text = 'text-[32px] md:text-[40px] font-bold leading-tight tracking-[-0.03em]';
  return (
    <h1 className="flex min-w-0 items-baseline" data-testid="page-title">
      <span className="relative inline-flex min-w-[2ch] max-w-full">
        <span aria-hidden="true" className={`invisible whitespace-pre max-md:py-1.5 ${text}`}>
          {value || 'Untitled'}
        </span>
        <input
          ref={input}
          aria-label="Page title"
          value={value}
          placeholder="Untitled"
          onFocus={() => {
            setDraft(name);
            setEditing(true);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            publish(event.target.value);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            // Enter, and ArrowDown as in a document (the title is the line above the body), move on into the body.
            const down = event.key === 'ArrowDown' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
            if (event.key !== 'Enter' && !down) return;
            event.preventDefault();
            // The editor is told first so it holds the keys typed from now on (typing gate); the title's own blur then saves the name.
            document.dispatchEvent(new CustomEvent(FOCUS_BODY_EVENT));
            event.currentTarget.blur();
            // Enter moves on into the body, as in Notion: the first block of the page.
            document.querySelector<HTMLElement>('[data-testid="page-editor-surface"] [contenteditable="true"]')?.focus();
          }}
          className={`absolute inset-0 w-full bg-transparent ${text} text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]`}
        />
      </span>
    </h1>
  );
}

interface PageTitleProps {
  item: Item;
  subpages: boolean;
  hasCover: boolean;
}

/** One row: the icon button, then the heading. The row starts 30 px under the bar (24 px under a cover band, which the icon never overlaps). */
export function PageTitle({ item, subpages, hasCover }: PageTitleProps) {
  return (
    <div data-testid="page-title-row" className={`flex min-w-0 items-center gap-3 ${hasCover ? 'pt-6' : 'pt-[30px]'}`}>
      <TitleIconButton item={item}>
        <TitleIcon item={item} />
      </TitleIconButton>
      <div className="min-w-0 flex-1">
        <TitleField item={item} subpages={subpages} />
      </div>
    </div>
  );
}
