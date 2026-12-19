/**
 * @file ItemPicker.tsx
 * @description A modal that finds any item by name and hands it back: pages, task lists, whiteboards, folders and files, each with its glyph and where it lives. With nothing typed it offers the items opened or changed lately that this device holds; typing searches the whole workspace.
 * Based on planneer@a73f6b2:frontend/src/components/common/CommandPalette.tsx (as the link picker)
 *
 * Used by: the editor's internal links, "Embed existing…" (which can also upload a file) and the table's item cells.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, Plus, Search, Upload } from '@/items/icons/lucide';
import { toastError } from '@frameer/components';
import { createNamedItem, hasExactName, namedTypesFor, NAMED_LABELS, type NamedType } from '@/app/shell/createNamed';
import { createInboxTask } from '@/app/shell/createTask';
import { baseName, shownName, withoutNativeExtension } from './registry';
import { Modal } from '@frameer/components';
import { fetchMeList } from '@/api/homeApi';
import { searchItemNames, searchWorkspace, type TaskHit } from '@/api/searchApi';
import type { ItemType } from '@/generated/itemTypes';
import { useItemsStore } from '@/stores/itemsStore';
import { rememberUnsynced } from '@/items/unsyncedItems';
import { listedNameOf } from '@/items/pageFolders';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { ItemGlyph } from './ItemGlyph';
import type { Item } from './types';
import { ItemName } from '@/items/ui/ItemName';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { FloatingPanel } from './ui/FloatingPanel';
import type { PanelAnchor } from './ui/anchor';
import { ItemPreviewPane } from './preview/ItemPreviewPane';

/** The heading of a group in the list (Tasks, Create), as in the search palette. */
const GROUP_HEADING = 'px-2 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';

/** What the picker knows of an item: enough to link to it and to show it. */
export type PickedItem = Pick<Item, 'id' | 'name' | 'type' | 'icon' | 'color' | 'path'>;

/** What the picker knows of a task: enough to link to it and to show it. */
export type PickedTask = Pick<TaskHit, 'id' | 'title' | 'list' | 'listName' | 'completed'>;

interface ItemPickerProps {
  title: string;
  onPick: (item: PickedItem) => void;
  onClose: () => void;
  /** Only these types are offered. */
  types?: readonly ItemType[];
  /** An item that cannot be picked (the page being edited, for a link to another page). */
  exclude?: string;
  /** Offers "Upload a file…": the chosen file is handed over and the picker closes. */
  onUpload?: (file: File) => void;
  /** Also finds single tasks, and offers "Create task" (the new task is picked): a mention with `@`. */
  onPickTask?: (task: PickedTask) => void;
  /** Offers one more row under the list, for something the picker cannot find: "New smart folder here…". */
  footerAction?: { label: string; onSelect: () => void };
  /** Offers to create an item with the typed name when none has it (the new item is picked). Default on. */
  creatable?: boolean;
  /** Opens as a popup under this point (the caret) instead of a modal, without the preview: the `@` and `[[` link picker. A phone keeps the sheet-like modal. */
  anchor?: PanelAnchor;
  /**
   * The `@` and `[[` list of the editor: what is typed after the `@` in the page is the query (the list has no field, the focus stays in the text),
   * and the editor sends the arrow and Enter keys to the handler registered here.
   */
  driven?: {
    query: string;
    register: (handler: ((event: Pick<KeyboardEvent, 'key' | 'preventDefault'>) => boolean) | null) => void;
    /** Told how many items and tasks match `query` once the search for it has settled (or as soon as anything matches). */
    onMatches?: (query: string, count: number) => void;
  };
}

const RECENT_LIMIT = 12;

const toPicked = ({ id, name, type, icon, color, path }: PickedItem): PickedItem => ({ id, name, type, icon, color, path });

/** Where an item is, as a name: its nearest ancestor this device knows, or Drive. */
function locationOf(path: string, byId: Readonly<Record<string, Item>>): string {
  const parent = path.split('/').filter(Boolean).pop();
  const folder = parent ? byId[parent] : undefined;
  // A page folder is named like its index page ("Recipes.dpage"): the app shows names without native extensions.
  return folder ? shownName(folder.name, folder.type) : parent ? 'In a folder' : 'Drive';
}

/** Mounted only while open, so every use starts with an empty search. */
export function ItemPicker({ title, onPick, onClose, types, exclude, onUpload, onPickTask, footerAction, creatable = true, anchor, driven }: ItemPickerProps) {
  const phone = useIsMobile();
  const popup = anchor !== undefined && !phone;
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const byId = useItemsStore((s) => s.byId);
  const [typed, setQuery] = useState('');
  const query = driven ? driven.query : typed;
  const [found, setFound] = useState<PickedItem[]>([]);
  // The search the matches belong to: until the answer for the current text arrives the list is filtered here from the items this device holds.
  const [foundFor, setFoundFor] = useState('');
  const [tasks, setTasks] = useState<PickedTask[]>([]);
  const [tasksFor, setTasksFor] = useState('');
  // Files are listed, not synced: the server's Recent adds the ones opened lately to what this device holds.
  const [opened, setOpened] = useState<Item[]>([]);
  // The highlighted row belongs to the text it was set for: a new query starts at the top again.
  const [activeAt, setActiveAt] = useState({ query: '', row: 0 });
  const active = activeAt.query === query ? activeAt.row : 0;
  const setActive = (row: number) => setActiveAt({ query, row });
  const listRef = useRef<HTMLUListElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const needle = query.trim();
  const typeKey = types?.join(',') ?? '';

  useEffect(() => {
    if (!workspace || needle === '') return;
    let current = true;
    const timer = setTimeout(() => {
      searchItemNames(workspace, needle, 20, typeKey ? (typeKey.split(',') as ItemType[]) : undefined)
        .then((hits) => {
          if (!current) return;
          setFound(hits.map(toPicked));
          setFoundFor(needle);
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [needle, workspace, typeKey]);

  useEffect(() => {
    if (!workspace) return;
    let current = true;
    fetchMeList('recent', workspace, RECENT_LIMIT)
      .then((listed) => {
        if (!current) return;
        const items = listed.map((entry) => entry.item);
        rememberUnsynced(items);
        setOpened(items);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [workspace]);

  const wantsTasks = onPickTask !== undefined;
  useEffect(() => {
    if (!workspace || needle === '' || !wantsTasks) return;
    let current = true;
    const timer = setTimeout(() => {
      searchWorkspace(workspace, needle, { include: ['tasks'], limit: 8 })
        .then(({ tasks: hits }) => {
          if (!current) return;
          setTasks(hits.map(({ id, title, list, listName, completed }) => ({ id, title, list, listName, completed })));
          setTasksFor(needle);
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [needle, workspace, wantsTasks]);

  const recent = useMemo(
    () =>
      [...Object.values(byId), ...opened.filter((item) => !byId[item.id])]
        .filter((item) => !item.hidden && !item.deleted && (!types || types.includes(item.type)))
        .sort((a, b) => b.updated.localeCompare(a.updated))
        .slice(0, RECENT_LIMIT)
        .map(toPicked),
    [byId, opened, types],
  );

  const interim = useMemo(() => {
    if (needle === '') return [];
    const lower = needle.toLowerCase();
    return Object.values(byId)
      .filter((item) => !item.hidden && !item.deleted && (!types || types.includes(item.type)) && baseName(item).toLowerCase().includes(lower))
      .sort((a, b) => Number(baseName(b).toLowerCase().startsWith(lower)) - Number(baseName(a).toLowerCase().startsWith(lower)) || b.updated.localeCompare(a.updated))
      .slice(0, 20)
      .map(toPicked);
  }, [needle, byId, types]);
  const results = (needle === '' ? recent : foundFor === needle ? found : interim).filter((item) => item.id !== exclude);
  const shownTasks = useMemo(() => (needle === '' || !wantsTasks ? [] : tasks), [needle, wantsTasks, tasks]);
  // "Create page “q”" rows follow the matches when the typed name is not already an item's name; "Create task" too, when tasks are wanted.
  const creates = useMemo<Array<NamedType | 'task'>>(() => {
    if (needle === '' || !creatable) return [];
    const itemTypes = hasExactName(results.map(baseName), needle) ? [] : namedTypesFor(types);
    return wantsTasks && !hasExactName(shownTasks.map((task) => task.title), needle) ? [...itemTypes, 'task'] : itemTypes;
  }, [needle, creatable, results, shownTasks, types, wantsTasks]);
  const taskStart = results.length;
  const createStart = taskStart + shownTasks.length;
  const count = createStart + creates.length;
  const index = Math.min(active, Math.max(count - 1, 0));
  const highlighted = results[index];

  const choose = (item: PickedItem | undefined) => {
    if (!item) return;
    onPick(item);
    onClose();
  };

  const chooseTask = (task: PickedTask | undefined) => {
    if (!task || !onPickTask) return;
    onPickTask(task);
    onClose();
  };

  const create = (type: NamedType | 'task') => {
    const failed = (error: unknown) => toastError(error instanceof Error ? error.message : 'Could not create the item');
    if (type === 'task') {
      createInboxTask(needle).then(chooseTask, failed);
      return;
    }
    createNamedItem(type, needle).then(choose, failed);
  };

  const chooseAt = (at: number) => {
    const type = creates[at - createStart];
    if (type) create(type);
    else if (at >= taskStart) chooseTask(shownTasks[at - taskStart]);
    else choose(results[at]);
  };

  const onKeyDown = (event: Pick<KeyboardEvent, 'key' | 'preventDefault'>): boolean => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(Math.min(index + 1, count - 1));
      return true;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(index - 1, 0));
      return true;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (count > 0) chooseAt(index);
      return true;
    }
    return false;
  };
  // The editor's keys reach the list through this; the text changing under the list starts the highlight at the top again.
  const keyHandler = useRef(onKeyDown);
  useEffect(() => {
    keyHandler.current = onKeyDown;
  });
  // The editor's list closes when a whole word goes without a match: it is told the count once the server has answered for this text.
  const onMatches = driven?.onMatches;
  const matchCount = results.length + shownTasks.length;
  const settled = needle === '' || (foundFor === needle && (!wantsTasks || tasksFor === needle));
  useEffect(() => {
    if (onMatches && (matchCount > 0 || settled)) onMatches(query, matchCount);
  }, [onMatches, query, matchCount, settled]);
  const register = driven?.register;
  useEffect(() => {
    if (!register) return undefined;
    register((event) => keyHandler.current(event));
    return () => register(null);
  }, [register]);

  // Driven by the page's text: a mouse down on the list must not take the caret out of the page.
  const keepFocus = (event: React.MouseEvent) => {
    if (driven) event.preventDefault();
  };

  const body = (
      <div className="flex flex-col gap-3">
        {driven ? null : <label className="relative block">
          <span className="sr-only">Search items</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="item-picker-list"
            aria-activedescendant={highlighted ? `item-picker-${highlighted.id}` : shownTasks[index - taskStart] ? `item-picker-task-${shownTasks[index - taskStart]?.id}` : creates[index - createStart] ? `item-picker-create-${creates[index - createStart]}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => void onKeyDown(event.nativeEvent)}
            placeholder="Search by name"
            className="h-10 w-full rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] pl-9 pr-3 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          />
        </label>}
        <div className="flex gap-3">
        <ul id="item-picker-list" ref={listRef} role="listbox" aria-label={needle === '' ? 'Recent items' : 'Matching items'} className={`flex ${popup ? "max-h-[260px]" : "max-h-[320px] min-h-[160px]"} min-w-0 flex-1 flex-col gap-0.5 overflow-y-auto`}>
          {count === 0 ? (
            <li className="px-2 py-6 text-center text-sm text-[var(--ink-2)]">{needle === '' ? 'Nothing here yet.' : `Nothing matches “${needle}”.`}</li>
          ) : (
            results.map((item, i) => (
              <li key={item.id} id={`item-picker-${item.id}`} role="option" aria-selected={i === index}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={keepFocus}
                  onClick={() => choose(item)}
                  onMouseEnter={() => setActive(i)}
                  className={`flex h-10 w-full items-center gap-2 rounded-[var(--radius-tree)] px-2 text-left text-sm outline-none ${
                    i === index ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : 'text-[var(--ink)] hover:bg-[var(--hover)]'
                  }`}
                >
                  <ItemGlyph item={item} size="sm" />
                  {/* Native extensions go by the name, whatever type a search hit or a recent entry carries (a page folder is named like its page). */}
                  <ItemName name={withoutNativeExtension(listedNameOf({ id: item.id, name: item.name, parent: item.path.split('/').filter(Boolean).pop() ?? '' }, byId))} type={item.type} />
                  <span className="ml-auto flex-shrink-0 text-xs text-[var(--ink-2)]">{locationOf(item.path, byId)}</span>
                </button>
              </li>
            ))
          )}
          {shownTasks.length > 0 ? (
            <li role="group" aria-label="Tasks">
              <p aria-hidden="true" className={GROUP_HEADING}>Tasks</p>
              <ul role="presentation" className="flex flex-col gap-0.5">
                {shownTasks.map((task, n) => (
                  <li key={task.id} id={`item-picker-task-${task.id}`} role="option" aria-selected={taskStart + n === index}>
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={keepFocus}
                      onClick={() => chooseTask(task)}
                      onMouseEnter={() => setActive(taskStart + n)}
                      className={`flex h-10 w-full items-center gap-2 rounded-[var(--radius-tree)] px-2 text-left text-sm outline-none ${
                        taskStart + n === index ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : 'text-[var(--ink)] hover:bg-[var(--hover)]'
                      }`}
                    >
                      <CheckSquare className="h-5 w-5 flex-none p-0.5 text-[var(--ink-2)]" aria-hidden="true" />
                      <span className="truncate">{task.title}</span>
                      <span className="ml-auto flex-shrink-0 text-xs text-[var(--ink-2)]">Task · {withoutNativeExtension(task.listName)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ) : null}
          {/* Making a new item is set apart from the items found, under its own heading, so the pages come first and a create is never picked for a match. */}
          {creates.length > 0 ? (
            <li role="group" aria-label="Create">
              <p aria-hidden="true" className={GROUP_HEADING}>Create</p>
              <ul role="presentation" className="flex flex-col gap-0.5">
                {creates.map((type, n) => (
                  <li key={type} id={`item-picker-create-${type}`} role="option" aria-selected={createStart + n === index}>
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={keepFocus}
                      onClick={() => create(type)}
                      onMouseEnter={() => setActive(createStart + n)}
                      className={`flex h-10 w-full items-center gap-2 rounded-[var(--radius-tree)] px-2 text-left text-sm outline-none ${
                        createStart + n === index ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : 'text-[var(--ink)] hover:bg-[var(--hover)]'
                      }`}
                    >
                      <Plus className="h-5 w-5 flex-none p-0.5" aria-hidden="true" />
                      <span className="truncate">
                        Create {type === 'task' ? 'task' : NAMED_LABELS[type]} “{needle}”
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ) : null}
        </ul>
        {popup ? null : <ItemPreviewPane id={highlighted?.id ?? null} fallback={highlighted} />}
        </div>
        {footerAction ? (
          <button type="button" onClick={footerAction.onSelect} className="flex h-9 items-center justify-center gap-2 rounded-[var(--radius-tab)] border border-[var(--line-2)] text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <Plus className="h-4 w-4" aria-hidden="true" />
            {footerAction.label}
          </button>
        ) : null}
        {onUpload ? (
          <>
            <button type="button" onClick={() => fileRef.current?.click()} className="flex h-9 items-center justify-center gap-2 rounded-[var(--radius-tab)] border border-[var(--line-2)] text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
              <Upload className="h-4 w-4" aria-hidden="true" />
              Upload a file…
            </button>
            <input
              ref={fileRef}
              type="file"
              hidden
              aria-label="Choose a file to upload"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                onUpload(file);
                onClose();
              }}
            />
          </>
        ) : null}
      </div>
  );

  // The link picker of the editor floats under the caret, so the sentence stays in view; everything else is a modal.
  if (popup) {
    return (
      <FloatingPanel anchor={anchor} onClose={onClose} label={title} role="dialog" autoFocus={false} className="float-surface w-[360px] max-w-[calc(100vw-16px)] rounded-[var(--radius-card)] p-2">
        {body}
      </FloatingPanel>
    );
  }
  return (
    <Modal isOpen onClose={onClose} title={title} size="2xl" mobileFullScreen={false}>
      {body}
    </Modal>
  );
}
