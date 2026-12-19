/**
 * @file PalettePreview.tsx
 * @description The palette's preview pane (320 px): a real thumbnail of the highlighted item (a file's thumbnail, a page drawn as a small sheet (cover, glyph, title, opening lines), otherwise its glyph), its name, where it lives and who edited it, the matching text with the hit highlighted (for a photo found by picture, "Found by picture: it shows “…”"), and "Open" and "Share". A task shows its list and due date; a person, a command and a suggestion explain what choosing them does.
 *
 * Used by: the command palette.
 */
import { Thumb } from '@/items/children/Thumb';
import { hasThumb } from '@/items/children/thumbSizes';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import { ItemGlyph } from '@/items/ItemGlyph';
import { Images } from '@/items/icons/lucide';
import { pathLabel } from '@/items/preview/pathLabel';
import { useFullItem } from '@/items/preview/useFullItem';
import { ItemName } from '@/items/ui/ItemName';
import { EditedBy } from '@/items/ui/EditedBy';
import { useItemsStore } from '@/stores/itemsStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { HighlightedText } from './HighlightedText';
import { MiniPage } from './MiniPage';
import type { PaletteEntry } from './paletteEntries';

const ACTION_NOTE: Partial<Record<PaletteEntry['action']['kind'], string>> = {
  go: 'Choose to go there.',
  create: 'Choose to create it.',
  createNamed: 'Makes it with the name you typed and opens it.',
  createTask: 'Adds it to your Inbox.',
  filterPerson: 'Adds a “from” chip and searches what they changed.',
  search: 'Runs this search again.',
  applyFilter: 'Adds this filter to the search.',
};

const PRIMARY =
  'flex h-[34px] flex-1 items-center justify-center rounded-full bg-[var(--color-button-primary-bg)] px-3 text-[13px] font-semibold text-[var(--color-button-primary-text)] outline-none hover:bg-[var(--color-button-primary-bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1';
const SECONDARY = 'flex h-[34px] items-center rounded-full border border-[var(--line-2)] px-3 text-[13px] font-semibold text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** A photo's picture from the result itself, while the full item is still being read (the server's results carry the thumbnails). */
function EntryPicture({ thumbs }: { thumbs: Record<string, string> }) {
  const url = useThumbUrl({ type: 'file', thumbs }, 'm');
  return url ? <img src={url} alt="" draggable={false} className="h-full w-full object-cover" /> : null;
}

export function PalettePreview({ entry, query, onOpen }: { entry: PaletteEntry | undefined; query: string; onOpen: (entry: PaletteEntry) => void }) {
  const id = entry?.action.kind === 'open' ? entry.action.id : null;
  const item = useFullItem(id);
  const byId = useItemsStore((s) => s.byId);
  const visited = useVisitedFoldersStore((s) => s.byId);
  const lookup = (folderId: string) => (byId[folderId] ?? visited[folderId])?.name;
  const shown = item ?? (entry?.type ? { name: entry.title, type: entry.type, icon: entry.icon ?? '', color: '', path: '', mime: entry.mime ?? '' } : undefined);

  return (
    <aside aria-label="Preview" data-testid="item-preview-pane" className="hidden w-[320px] flex-none flex-col gap-3 border-l border-[var(--line)] bg-[var(--paper-2)] p-4 md:flex">
      {entry && shown ? (
        <>
          <div className="relative flex h-[196px] flex-none items-center justify-center overflow-hidden rounded-[13px] bg-[var(--paper-3)]">
            {item && hasThumb(item) ? (
              <Thumb item={item} size="m" />
            ) : !item && entry.thumbs ? (
              <EntryPicture thumbs={entry.thumbs} />
            ) : item?.excerpt ? (
              <MiniPage item={item} />
            ) : (
              <ItemGlyph item={shown} size="lg" />
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
              <ItemName name={shown.name} type={shown.type} context="drive" />
            </p>
            <p className="truncate text-[12.5px] text-[var(--ink-2)]" data-testid="item-preview-meta">
              {entry.scope === 'photos' && entry.subtitle ? (
                // A photo's row already says "Photo · 12 Jun 2024".
                entry.subtitle
              ) : (
                <>
                  {kindLabel(glyphKindOf({ type: shown.type, name: shown.name, mime: item?.mime ?? entry.mime ?? '' }))}
                  {shown.path !== '' ? ` · ${pathLabel(shown.path, lookup)}` : entry.subtitle ? ` · ${entry.subtitle}` : ''}
                </>
              )}
              {item ? (
                <>
                  {' · edited '}
                  <EditedBy item={item} />
                </>
              ) : null}
            </p>
          </div>
          {entry.group === 'By picture' && query ? (
            <p className="flex items-center gap-1.5 text-[12.5px] text-[var(--ink-2)]" data-testid="preview-by-picture">
              <Images className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
              <span>Found by picture: it shows “{query}”</span>
            </p>
          ) : null}
          {entry.snippet ?? entry.textSnippet ? (
            <p className="rounded-xl bg-[var(--paper)] p-2.5 text-[12.5px] leading-[18px] text-[var(--ink-2)]" data-testid="preview-snippet">
              “…
              <HighlightedText snippet={entry.snippet ?? entry.textSnippet} />
              …”
            </p>
          ) : null}
          <div className="mt-auto flex gap-1.5">
            <button type="button" onClick={() => onOpen(entry)} className={PRIMARY}>
              Open
            </button>
            {item ? (
              <button type="button" onClick={() => useShareDialogStore.getState().open(item)} className={SECONDARY}>
                Share
              </button>
            ) : null}
          </div>
        </>
      ) : entry ? (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] font-semibold text-[var(--ink)]">
            <HighlightedText text={entry.title} query={entry.highlight ? query : ''} />
          </p>
          {entry.subtitle ? <p className="text-[12.5px] text-[var(--ink-2)]">{entry.subtitle}</p> : null}
          {entry.snippet ? (
            <p className="rounded-xl bg-[var(--paper)] p-2.5 text-[12.5px] leading-[18px] text-[var(--ink-2)]">
              <HighlightedText snippet={entry.snippet} />
            </p>
          ) : null}
          {ACTION_NOTE[entry.action.kind] ? <p className="text-[12.5px] text-[var(--ink-2)]">{ACTION_NOTE[entry.action.kind]}</p> : null}
        </div>
      ) : null}
    </aside>
  );
}
