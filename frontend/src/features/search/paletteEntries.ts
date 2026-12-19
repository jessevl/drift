/**
 * @file paletteEntries.ts
 * @description What the command palette lists (pure): synced items whose names match and the server's name matches ("Best match"), what was found inside pages, PDFs and tasks (its own group, with highlighted snippets), records of bases (their own group), smart folders, commands, the "Create ..." entries for the typed name and the people whose name matches. Each entry belongs to a scope (Files, Photos, Pages, Tasks, People, Commands; the Photos scope's own entries come from photoFilters.ts); the scope tabs, their counts and the caps of the collapsed list are computed here too.
 * Based on planneer@a73f6b2:frontend/src/components/common/CommandPalette.tsx and hooks/useLocalSearch.ts
 *
 * Pure, so ranking, scopes and filtering can be tested without rendering (a task's due date is worded against today's date, as the task rows word it).
 * Used by: the command palette.
 */
import type { RowHit, SearchHit, TaskHit } from '@/api/searchApi';
import { matchesFilters } from '@/items/filters';
import { dueLabelInline } from '@/lib/dueLabel';
import { baseName, shownName } from '@/items/registry';
import type { Item, ItemType } from '@/items/types';
import { isVisible, type ItemsSnapshot } from '@/stores/selectors/tree';
import type { PaletteFilters, Person } from './queryFilters';

export type PaletteScope = 'all' | 'files' | 'photos' | 'pages' | 'tasks' | 'people' | 'commands';

export const SCOPES: ReadonlyArray<{ id: PaletteScope; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'files', label: 'Files' },
  // Photos' own search with its filters: its own results, not a slice of All's.
  { id: 'photos', label: 'Photos' },
  { id: 'pages', label: 'Pages' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'people', label: 'People' },
  { id: 'commands', label: 'Commands' },
];

/** The scope Tab (or Shift+Tab) moves to, wrapping around. */
export function cycleScope(current: PaletteScope, backwards = false): PaletteScope {
  const at = SCOPES.findIndex((scope) => scope.id === current);
  return SCOPES[(at + (backwards ? -1 : 1) + SCOPES.length) % SCOPES.length]?.id ?? 'all';
}

/** What choosing an entry does. */
export type PaletteAction =
  /** `type` lets a page or a task list open in its own app (Pages, Tasks) from the first frame; files and folders open in the Drive. */
  | { kind: 'open'; id: string; type?: ItemType }
  | { kind: 'openTask'; list: string; task: string }
  /** Open a base with a record's panel (`?row=`). */
  | { kind: 'openRow'; base: string; row: string }
  | { kind: 'go'; to: string }
  | { kind: 'create'; what: 'page' | 'task' | 'folder' | 'whiteboard' | 'tasks' }
  /** Make an item with the typed name. */
  | { kind: 'createNamed'; type: 'page' | 'tasks' | 'whiteboard'; name: string }
  /** Make a task with the typed title, in the default list. */
  | { kind: 'createTask'; title: string }
  /** Search for what this person changed: adds a "from <name>" chip. */
  | { kind: 'filterPerson'; id: string }
  /** Run an earlier search again (the empty palette's "Recent searches"). */
  | { kind: 'search'; q: string; filters: PaletteFilters }
  /** Add a suggested filter's chips (the empty palette's "Try a filter"). */
  | { kind: 'applyFilter'; filters: PaletteFilters };

export type PaletteGroup =
  | 'Best match'
  | 'Recent'
  | 'Inside pages and files'
  | 'Tasks'
  | 'Records in bases'
  | 'Smart folders'
  // Found by Compass (aiEntries.ts), below the exact matches: by meaning, and photos found by what their picture shows.
  | 'By meaning'
  | 'By picture'
  // The Photos scope's word matches (name, place, camera, month), above its "By picture" group.
  | 'By name, place or date'
  | 'Commands'
  | 'Create'
  | 'People'
  // The empty palette, before anything is typed.
  | 'Recent searches'
  | 'Try a filter'
  | 'Saved as smart folders';

export interface PaletteEntry {
  id: string;
  group: PaletteGroup;
  scope: Exclude<PaletteScope, 'all'>;
  title: string;
  subtitle?: string;
  /** A server snippet (escaped, `<mark>` around hits) for a match inside a document or task. */
  snippet?: string;
  /** A snippet of the item's text for the preview only, on a name match whose Markdown, PDF or page text holds the words too. */
  textSnippet?: string;
  /** The item type, for the glyph; commands have none. */
  type?: ItemType;
  icon?: string;
  mime?: string;
  /** The thumbnails of a photo or video, so its row shows the picture instead of a glyph. */
  thumbs?: Record<string, string>;
  /** The user who last edited the item, for the avatar. */
  editor?: string;
  /** Whether the title is highlighted with the typed words (names the device or the server matched). */
  highlight?: boolean;
  /** A Create row that makes one type: the scope tab it also shows in (Create task in Tasks, Create page in Pages). */
  alsoIn?: 'pages' | 'tasks';
  /** Shown only in that scope tab, not under All or Commands (the phone's Create task: its All has the one Create page row). */
  scopedOnly?: boolean;
  action: PaletteAction;
}

const MAX_LOCAL = 8;
/** The collapsed "All" list shows this many of each result group; ⇧↵ shows the rest. */
const COLLAPSED_CAPS: Partial<Record<PaletteGroup, number>> = { 'Best match': 5, 'Inside pages and files': 4, Tasks: 4, 'Records in bases': 4, People: 2, 'By meaning': 4, 'By picture': 4 };

/** How well a name matches: lower is better; null when it does not match. */
export function matchRank(name: string, query: string): number | null {
  const n = name.toLowerCase();
  const q = query.toLowerCase().trim();
  if (q === '') return null;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.split(/[\s\-_.]+/).some((word) => word.startsWith(q))) return 2;
  return n.includes(q) ? 3 : null;
}

/** Pages are their own scope, task lists belong to Tasks, everything else is Files. */
function scopeOfType(type: ItemType): 'files' | 'pages' | 'tasks' {
  return type === 'page' ? 'pages' : type === 'tasks' ? 'tasks' : 'files';
}

/** Where an item lives, as names ("Clients / Studio Noord / Contracts"); "Drive" for the root. A folder this device does not sync shows as "…" rather than a wrong name. */
export function folderPathText(path: string, snapshot: ItemsSnapshot): string {
  const names = path
    .split('/')
    .filter(Boolean)
    .map((id) => snapshot.byId[id]?.name ?? '…')
    .filter((name, i, all) => name !== '…' || all[i - 1] !== '…');
  return names.length > 0 ? names.join(' / ') : 'Drive';
}

/** Photos and videos show their picture in a result row. */
const isPicture = (mime: string | undefined): boolean => mime !== undefined && (mime.startsWith('image/') || mime.startsWith('video/'));

function itemEntry(item: Item, snapshot: ItemsSnapshot, group: PaletteGroup, highlight: boolean): PaletteEntry {
  return {
    id: `item-${item.id}`,
    group,
    scope: scopeOfType(item.type),
    title: item.name,
    subtitle: folderPathText(item.path, snapshot),
    type: item.type,
    icon: item.icon || undefined,
    mime: item.mime || undefined,
    ...(item.thumbs && isPicture(item.mime) ? { thumbs: item.thumbs } : {}),
    editor: item.lastEditedBy || item.updatedBy || undefined,
    highlight,
    action: { kind: 'open', id: item.id, type: item.type },
  };
}

/** Synced items whose names match, best matches first; with no text, the items changed last. */
export function localItemEntries(snapshot: ItemsSnapshot, query: string, limit = MAX_LOCAL, filters: PaletteFilters = {}, now: number = Date.now()): PaletteEntry[] {
  const visible = Object.values(snapshot.byId).filter(isVisible).filter((item) => matchesFilters(item, filters, now));
  if (query.trim() === '') {
    return visible
      .filter((item) => !item.system)
      .sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0))
      .slice(0, limit)
      .map((item) => itemEntry(item, snapshot, 'Recent', false));
  }
  return visible
    .flatMap((item) => {
      // Matches the base name; the extension only counts when the query has a dot, so "pa" does not match every ".dpage".
      const rank = matchRank(baseName(item), query) ?? (query.includes('.') ? matchRank(item.name, query) : null);
      return rank === null ? [] : [{ item, rank }];
    })
    .sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id))
    .slice(0, limit)
    .map(({ item }) => itemEntry(item, snapshot, 'Best match', true));
}

interface CommandDef {
  id: string;
  title: string;
  keywords: string[];
  action: PaletteAction;
}

const COMMANDS: CommandDef[] = [
  { id: 'new-page', title: 'New page', keywords: ['create', 'add', 'document', 'note'], action: { kind: 'create', what: 'page' } },
  { id: 'new-task', title: 'New task', keywords: ['create', 'add', 'todo'], action: { kind: 'create', what: 'task' } },
  { id: 'new-folder', title: 'New folder', keywords: ['create', 'add', 'directory'], action: { kind: 'create', what: 'folder' } },
  { id: 'new-board', title: 'New whiteboard', keywords: ['create', 'add', 'draw', 'canvas'], action: { kind: 'create', what: 'whiteboard' } },
  { id: 'go-home', title: 'Go to Home', keywords: ['open', 'navigate', 'dashboard'], action: { kind: 'go', to: '/' } },
  { id: 'go-drive', title: 'Go to Drive', keywords: ['open', 'navigate', 'files', 'folders'], action: { kind: 'go', to: '/drive' } },
  { id: 'go-pages', title: 'Go to Pages', keywords: ['open', 'navigate', 'wiki', 'notes'], action: { kind: 'go', to: '/pages' } },
  { id: 'go-tasks', title: 'Go to Tasks', keywords: ['open', 'navigate', 'todo'], action: { kind: 'go', to: '/tasks' } },
  { id: 'go-today', title: 'Go to Today', keywords: ['open', 'navigate', 'tasks', 'due'], action: { kind: 'go', to: '/tasks/today' } },
  { id: 'go-whiteboards', title: 'Go to Whiteboards', keywords: ['open', 'navigate', 'boards'], action: { kind: 'go', to: '/whiteboards' } },
  { id: 'go-trash', title: 'Go to Trash', keywords: ['open', 'navigate', 'deleted'], action: { kind: 'go', to: '/drive/trash' } },
];

/** Commands whose title or keywords contain the text; all of them for empty text. */
export function commandEntries(query: string): PaletteEntry[] {
  const q = query.toLowerCase().trim();
  return COMMANDS.filter((c) => q === '' || c.title.toLowerCase().includes(q) || c.keywords.some((k) => k.includes(q))).map((c) => ({
    id: `command-${c.id}`,
    group: 'Commands' as const,
    scope: 'commands' as const,
    title: c.title,
    action: c.action,
  }));
}

const CREATE_NAMED = [
  { type: 'page', label: 'page' },
  { type: 'tasks', label: 'task list' },
  { type: 'whiteboard', label: 'whiteboard' },
] as const;

/**
 * "Create page “q”", "Create task list “q”", "Create whiteboard “q”" and "Create task “q”", offered when the typed text is
 * not already the name of an item; none for empty text. On a phone (`single`) one row, "Create page", is enough: four rows
 * filled the sheet under two real results, and the Add sheet makes the rest. A scope tab for one type offers that type's
 * row only: Tasks offers Create task (on a phone too), Pages offers Create page; the person asked for that kind of thing.
 */
export function createNamedEntries(snapshot: ItemsSnapshot, query: string, single = false): PaletteEntry[] {
  const name = query.trim();
  if (name === '') return [];
  if (Object.values(snapshot.byId).some((item) => isVisible(item) && matchRank(baseName(item), name) === 0)) return [];
  const task: PaletteEntry = { id: 'create-task', group: 'Create', scope: 'commands', alsoIn: 'tasks', title: `Create task “${name}”`, subtitle: 'In Inbox', action: { kind: 'createTask', title: name } };
  const rows = CREATE_NAMED.map(({ type, label }): PaletteEntry => ({ id: `create-${type}`, group: 'Create', scope: 'commands', ...(type === 'page' ? { alsoIn: 'pages' as const } : {}), title: `Create ${label} “${name}”`, action: { kind: 'createNamed', type, name } }));
  if (single) return [...rows.filter((row) => row.id === 'create-page'), { ...task, scopedOnly: true }];
  return [...rows, task];
}

/**
 * Server hits as entries, unless the device already knows that item: name matches join "Best match", matches inside a
 * document get their own group. A tag match joins "Best match" with "Tagged …" on its second line; the device
 * does not search tags, so it is shown for a synced item too, unless the device listed that item by its name (`listed`).
 */
export function serverEntries(hits: readonly SearchHit[], known: ReadonlySet<string>, snapshot: ItemsSnapshot, listed: ReadonlySet<string> = known): PaletteEntry[] {
  return hits
    .filter((hit) => !known.has(hit.id) || hit.match === 'content' || (hit.match === 'tag' && !listed.has(hit.id)))
    .map((hit) => {
      const inside = hit.match === 'content';
      return {
        id: `server-${hit.match}-${hit.id}`,
        group: inside ? ('Inside pages and files' as const) : ('Best match' as const),
        scope: scopeOfType(hit.type),
        title: hit.name,
        subtitle: hit.folders ? (hit.folders.filter(Boolean).join(' / ') || 'Drive') : folderPathText(hit.path, snapshot),
        snippet: inside ? hit.snippet : undefined,
        textSnippet: inside ? undefined : hit.snippet,
        type: hit.type,
        icon: hit.icon || undefined,
        mime: hit.mime || undefined,
        ...(hit.thumbs && isPicture(hit.mime) ? { thumbs: hit.thumbs } : {}),
        editor: hit.updatedBy || undefined,
        highlight: hit.match === 'name',
        action: { kind: 'open', id: hit.id, type: hit.type } as const,
      };
    });
}

/** Tasks that matched, in the same group as matches inside documents. */
export function taskEntries(tasks: readonly TaskHit[]): PaletteEntry[] {
  return tasks.map((task) => ({
    id: `task-${task.id}`,
    group: 'Tasks' as const,
    scope: 'tasks' as const,
    title: task.title,
    subtitle: `${task.listName ? `in ${shownName(task.listName, 'tasks')}` : 'Task'}${task.dueDate ? ` · due ${dueLabelInline(task.dueDate.slice(0, 10))}` : ''}`,
    snippet: task.titleSnippet || undefined,
    type: 'tasks' as const,
    action: { kind: 'openTask' as const, list: task.list, task: task.id },
  }));
}

/** Records of bases that matched, in their own group, each under its base ("in Hiring · Notes") with the cell's snippet. */
export function rowEntries(rows: readonly RowHit[]): PaletteEntry[] {
  return rows.map((row) => ({
    id: `row-${row.base}-${row.id}`,
    group: 'Records in bases' as const,
    scope: 'files' as const,
    title: row.title || 'Untitled',
    subtitle: `in ${row.baseName}${row.fieldName ? ` · ${row.fieldName}` : ''}`,
    snippet: row.snippet || undefined,
    type: 'base' as const,
    action: { kind: 'openRow' as const, base: row.base, row: row.id },
  }));
}

/** The members whose name contains the text; with no text, all of them (for the People scope). */
export function peopleEntries(people: readonly Person[], query: string, me: string): PaletteEntry[] {
  const q = query.toLowerCase().trim();
  return people
    .filter((p) => q === '' || p.name.toLowerCase().includes(q))
    .map((p) => ({
      id: `person-${p.id}`,
      group: 'People' as const,
      scope: 'people' as const,
      title: p.id === me ? `${p.name} (you)` : p.name,
      subtitle: 'Search what this person changed',
      editor: p.id,
      action: { kind: 'filterPerson' as const, id: p.id },
    }));
}

/** Smart folders as destinations: name and count (or the rule sentence while the count is unknown). */
export function smartFolderEntries(items: readonly PaletteEntry[], snapshot: ItemsSnapshot, counts: Readonly<Record<string, { total: number; capped: boolean } | null | undefined>>): PaletteEntry[] {
  return items.map((entry) => {
    const id = entry.action.kind === 'open' ? entry.action.id : '';
    const count = counts[id];
    const text = count ? (count.capped ? '999+ matches' : count.total === 1 ? '1 match' : `${count.total} matches`) : (snapshot.byId[id]?.excerpt ?? '');
    return { ...entry, group: 'Smart folders' as const, scope: 'files' as const, title: entry.title.replace(/\.dsmart$/i, ''), subtitle: text || undefined, highlight: false };
  });
}

/**
 * What the palette knows when it builds the list. The server applies the filters (kind, editor, time) to `hits`; the
 * device applies them to its own items. Tasks carry no kind or editor, so the server leaves them out while a filter is on.
 */
export interface EntryInput {
  snapshot: ItemsSnapshot;
  query: string;
  filters?: PaletteFilters;
  hits?: readonly SearchHit[];
  tasks?: readonly TaskHit[];
  rows?: readonly RowHit[];
  smartCounts?: Parameters<typeof smartFolderEntries>[2];
  people?: readonly Person[];
  me?: string;
  now?: number;
  /** One Create row instead of four (a phone's sheet is short). */
  singleCreate?: boolean;
}

/** All entries, in display order: best matches, matches inside documents and tasks, smart folders, commands, people, then the create entries. */
export function buildEntries({ snapshot, query, filters = {}, hits = [], tasks = [], rows = [], smartCounts = {}, people = [], me = '', now = Date.now(), singleCreate = false }: EntryInput): PaletteEntry[] {
  // Items have no due date: "due soon" leaves only tasks.
  const all = filters.due ? [] : localItemEntries(snapshot, query, MAX_LOCAL, filters, now);
  const items = all.filter((entry) => entry.type !== 'smart');
  const smart = smartFolderEntries(
    all.filter((entry) => entry.type === 'smart'),
    snapshot,
    smartCounts,
  );
  const listed = new Set(items.map((entry) => (entry.action.kind === 'open' ? entry.action.id : '')));
  // Local matches beyond the cap are not repeated by the server either.
  const known = new Set(listed);
  for (const item of Object.values(snapshot.byId)) known.add(item.id);
  const fromServer = serverEntries(hits, known, snapshot, listed);
  // An item the device lists itself still gets the text snippet the server found for its name match.
  const textSnippets = new Map(hits.filter((hit) => hit.match === 'name' && hit.snippet).map((hit) => [hit.id, hit.snippet]));
  const withText = (entry: PaletteEntry): PaletteEntry => {
    const found = entry.action.kind === 'open' ? textSnippets.get(entry.action.id) : undefined;
    return found && !entry.textSnippet ? { ...entry, textSnippet: found } : entry;
  };
  const filtered = Boolean(filters.due || filters.kinds?.length || filters.people?.length || (filters.modified && filters.modified !== 'any'));
  return [
    ...items.map(withText),
    ...fromServer.filter((entry) => entry.group === 'Best match'),
    ...fromServer.filter((entry) => entry.group !== 'Best match'),
    ...taskEntries(tasks),
    ...rowEntries(rows),
    ...smart,
    ...(filtered ? [] : commandEntries(query)),
    ...(query.trim() === '' ? [] : peopleEntries(people, query, me)),
    ...(filtered ? [] : createNamedEntries(snapshot, query, singleCreate)),
  ];
}

/** The entries a scope shows ("All" shows every one), with the Create row of the scope's own type in Tasks and Pages. */
export function entriesInScope(entries: readonly PaletteEntry[], scope: PaletteScope): PaletteEntry[] {
  return entries.filter((entry) => (entry.alsoIn !== undefined && entry.alsoIn === scope) || (!entry.scopedOnly && (scope === 'all' || entry.scope === scope)));
}

/** The number on each scope tab: results only, never the commands and create entries that "All" also lists. */
export function scopeCounts(entries: readonly PaletteEntry[]): Record<PaletteScope, number> {
  const counts: Record<PaletteScope, number> = { all: 0, files: 0, photos: 0, pages: 0, tasks: 0, people: 0, commands: 0 };
  for (const entry of entries) {
    if (entry.scopedOnly) continue;
    counts[entry.scope] += 1;
    if (entry.group !== 'Commands' && entry.group !== 'Create') counts.all += 1;
  }
  return counts;
}

/** The collapsed "All" list: each result group cut to its cap. Single scopes and the expanded list show everything. */
export function collapseEntries(entries: readonly PaletteEntry[], scope: PaletteScope, expanded: boolean): PaletteEntry[] {
  if (scope !== 'all' || expanded) return [...entries];
  const seen: Partial<Record<PaletteGroup, number>> = {};
  return entries.filter((entry) => {
    const cap = COLLAPSED_CAPS[entry.group];
    seen[entry.group] = (seen[entry.group] ?? 0) + 1;
    return cap === undefined || (seen[entry.group] ?? 0) <= cap;
  });
}
