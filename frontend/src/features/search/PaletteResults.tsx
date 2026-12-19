/**
 * @file PaletteResults.tsx
 * @description The palette's result list: entries in groups (Best match, Inside pages and files, Tasks, Smart folders, By picture (its heading says "photos that show “…”" beside the pictures glyph), Commands, ...), each row a glyph, the name with the typed words highlighted (a native extension is shown dimmed but left out of the accessible name), a line with the folder or the matching text, and the avatar of the last editor. "Try a filter" is a wrap of chips. The rows are options of one listbox, so the arrows and Enter work on every entry. A search that finds nothing but what it could create says so in a plain line above the Create rows.
 *
 * Used by: the command palette.
 */
import { Fragment } from 'react';
import { Clock, CornerDownLeft, Filter, Images } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { displayName } from '@/items/registry';
import { Avatar } from '@/items/ui/Avatar';
import { usePeopleStore } from '@/stores/peopleStore';
import { PathLine } from './PathLine';
import { HighlightedText } from './HighlightedText';
import type { PaletteEntry, PaletteGroup } from './paletteEntries';

interface Props {
  entries: readonly PaletteEntry[];
  selected: number;
  listId: string;
  query: string;
  onHover: (index: number) => void;
  onChoose: (entry: PaletteEntry) => void;
  emptyText: string | null;
  /** The plain line above the Create rows when the search found nothing else ("Nothing found for “recipe”"). */
  nothingText?: string | null;
}

interface Group {
  name: PaletteGroup;
  entries: Array<{ entry: PaletteEntry; index: number }>;
}

function groupsOf(entries: readonly PaletteEntry[]): Group[] {
  const groups: Group[] = [];
  entries.forEach((entry, index) => {
    const last = groups.at(-1);
    if (last && last.name === entry.group) last.entries.push({ entry, index });
    else groups.push({ name: entry.group, entries: [{ entry, index }] });
  });
  return groups;
}

function Editor({ id }: { id: string }) {
  const name = usePeopleStore((s) => s.names[id]);
  // An editor this workspace does not list shows no avatar rather than a question mark.
  return name ? <Avatar userId={id} name={name} size="lg" /> : null;
}

/** A photo's or video's own small picture in place of the glyph (the tile's thumbnail, same size as the glyph's box). */
function Picture({ entry, thumbs }: { entry: PaletteEntry; thumbs: Record<string, string> }) {
  const url = useThumbUrl({ type: 'file', thumbs }, 's');
  return url ? <img src={url} alt="" loading="lazy" draggable={false} className="h-8 w-8 flex-none rounded-[8px] bg-[var(--paper-3)] object-cover" /> : <ItemGlyph item={{ type: 'file', icon: entry.icon, name: entry.title, mime: entry.mime }} />;
}

function Leading({ entry }: { entry: PaletteEntry }) {
  if (entry.thumbs) return <Picture entry={entry} thumbs={entry.thumbs} />;
  if (entry.type) return <ItemGlyph item={{ type: entry.type, icon: entry.icon, name: entry.title, mime: entry.mime }} />;
  if (entry.action.kind === 'search') return <Clock className="h-4 w-4 text-[var(--ink-3)]" aria-hidden="true" />;
  if (entry.action.kind === 'filterPerson') return <Editor id={entry.action.id} />;
  return <CornerDownLeft className="h-4 w-4 text-[var(--ink-3)]" aria-hidden="true" />;
}

function Title({ entry, query, on }: { entry: PaletteEntry; query: string; on: boolean }) {
  const tone = on ? 'text-[var(--coral-ink)]' : 'text-[var(--ink)]';
  const typed = entry.highlight ? query : '';
  if (entry.action.kind === 'openTask') {
    // A task's title comes back from the server with its hits marked.
    return <span className={`truncate text-sm font-medium ${tone}`}>{entry.snippet ? <HighlightedText snippet={entry.snippet} /> : <HighlightedText text={entry.title} query={typed} />}</span>;
  }
  if (entry.type) {
    const { text: base, ext } = displayName(entry.title, entry.type, 'drive');
    // A native extension (`.dpage`) is shown dimmed, as Drive shows it, but not read out: it is how the file is stored, not part of its name ("Pancakes", not "Pancakes.dpage"). A file's own extension (`.pdf`) is read.
    const native = ext !== '' && displayName(entry.title, entry.type, 'app').ext === '';
    return (
      <span className={`truncate text-sm font-medium ${tone}`}>
        <HighlightedText text={base} query={typed} />
        {ext === '' ? null : (
          <span className="font-normal text-[var(--ink-2)]" aria-hidden={native ? true : undefined}>
            {ext}
          </span>
        )}
      </span>
    );
  }
  return (
    <span className={`truncate text-sm font-medium ${tone}`}>
      <HighlightedText text={entry.title} query={typed} />
    </span>
  );
}

/** A group's spoken name; "By picture" says what it means. */
function groupLabel(name: PaletteGroup, query: string): string {
  return name === 'By picture' && query ? `By picture: photos that show ${query}` : name;
}

/** A match inside a page or file: its row shows the matching text. */
function inDocument(entry: PaletteEntry): boolean {
  return entry.group === 'Inside pages and files' && Boolean(entry.snippet) && entry.action.kind === 'open';
}

export function PaletteResults({ entries, selected, listId, query, onHover, onChoose, emptyText, nothingText = null }: Props) {
  const groups = groupsOf(entries);
  return (
    <div id={listId} role="listbox" aria-label="Results" className="min-h-0 min-w-0 flex-1 overflow-y-auto p-2">
      {entries.length === 0 && emptyText ? <p className="px-3 py-8 text-center text-sm text-[var(--ink-2)]">{emptyText}</p> : null}
      {entries.length > 0 && nothingText ? (
        <p data-testid="palette-nothing" className="px-2.5 pb-1 pt-2 text-sm text-[var(--ink-2)]">
          {nothingText}
        </p>
      ) : null}
      {groups.map((group) => (
        <div key={group.name} role="group" aria-label={groupLabel(group.name, query)}>
          {group.name === 'By picture' ? (
            // Found by what the picture shows, not by a word in the file: the heading says so in words (no AI mark: nothing was written).
            <p aria-hidden="true" data-testid="by-picture-heading" className="flex min-w-0 items-center gap-1.5 px-2.5 pb-1 pt-2.5 text-[11px] text-[var(--ink-2)]">
              <Images className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
              <span className="flex-none font-semibold uppercase tracking-[0.08em]">By picture</span>
              {query ? <span className="truncate text-[12px]">· photos that show “{query}”</span> : null}
            </p>
          ) : (
            <p aria-hidden="true" className="px-2.5 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
              {group.name}
            </p>
          )}
          <div className={group.name === 'Try a filter' ? 'flex flex-wrap gap-2 px-1.5 pb-1' : 'flex flex-col gap-0.5'}>
            {group.entries.map(({ entry, index }) => {
              const on = index === selected;
              const common = { id: `${listId}-${index}`, role: 'option', 'aria-selected': on, onMouseMove: () => onHover(index), onClick: () => onChoose(entry) } as const;
              if (group.name === 'Try a filter') {
                return (
                  <div key={entry.id} {...common} className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium ${on ? 'border-[var(--coral-line)] bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'border-[var(--line-2)] text-[var(--ink)]'}`}>
                    <Filter className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                    {entry.title}
                  </div>
                );
              }
              return (
                <Fragment key={entry.id}>
                  <div {...common} data-testid="palette-row" className={`flex ${group.name === 'Create' ? 'h-11' : 'h-14'} flex-none cursor-pointer items-center gap-3 rounded-xl px-2.5 ${on ? 'bg-[var(--coral-soft)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : ''}`}>
                    <span className="flex w-[30px] flex-none items-center justify-center">
                      <Leading entry={entry} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <Title entry={entry} query={query} on={on} />
                      {inDocument(entry) ? (
                        <span className="truncate text-[12.5px] text-[var(--ink-2)]" data-testid="snippet">
                          <HighlightedText snippet={entry.snippet} />
                        </span>
                      ) : entry.subtitle && group.name !== 'Create' ? (
                        entry.type && entry.action.kind === 'open' && entry.scope !== 'photos' ? (
                          <PathLine path={entry.subtitle} className="text-[12.5px] text-[var(--ink-2)]" />
                        ) : (
                          <span className="truncate text-[12.5px] text-[var(--ink-2)]">{entry.subtitle}</span>
                        )
                      ) : null}
                    </span>
                    {group.name === 'Create' && entry.subtitle ? <span className="flex-none text-xs text-[var(--ink-2)]">{entry.subtitle}</span> : null}
                    {inDocument(entry) && entry.subtitle ? (
                      <PathLine path={entry.subtitle} className="hidden max-w-[44%] flex-none text-xs text-[var(--ink-2)] sm:flex" />
                    ) : null}
                    {entry.editor && entry.action.kind !== 'filterPerson' ? <Editor id={entry.editor} /> : null}
                  </div>
                </Fragment>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
