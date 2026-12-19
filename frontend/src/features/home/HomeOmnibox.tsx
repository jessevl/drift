/**
 * @file HomeOmnibox.tsx
 * @description Home's one field: it searches and creates from plain language. A line that starts with "task" turns the field into the quick-add field of Tasks (a "Task" mode chip leads, chips sit inside the field, the token being typed gets suggestions, one line says where the task lands; ⌫ on the emptied field returns to search). Any other type word ("page Meeting notes") shows what it will make as chips under the field; ↵ makes it and ⇧↵ searches instead. Any other text is a search: ↵ opens the command palette with it.
 *
 * The task parser and the quick-add field come from the route (`parseTask`, `TaskFieldContext`), so Home does not import the tasks feature. Without the field (tests) a task line shows its chips under the plain field as the other types do.
 * Used by: the Home screen.
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { CalendarDays, Clock, Flag, FolderPlus, ListPlus, Plus, Search, Shapes, StickyNote, Table2, Tag, type LucideIcon } from '@/items/icons/lucide';
import { toastError, toastInfo } from '@frameer/components';
import { useRouterNavigation } from '@/app/useRouterNavigation';
import { hueChipStyle, type HueName } from '@frameer/lib/hues';
import { tagHue } from '@/items/tagColor';
import { baseName } from '@/items/registry';
import { useTaskField } from '@/lib/taskField';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { tasksLists } from '@/stores/selectors/lists';
import { useUIStore } from '@/stores/uiStore';
import { createFromOmnibox } from './createFromOmnibox';
import { parseOmnibox, taskLineRest, type OmniChip, type OmniType, type ParsedTask } from './omnibox';

const TYPE_ICON: Record<OmniType, LucideIcon> = { task: ListPlus, page: StickyNote, board: Shapes, base: Table2, folder: FolderPlus };
const KIND_HUE: Record<Exclude<OmniChip['kind'], 'tag'>, HueName> = { type: 'green', date: 'orange', time: 'orange', priority: 'red' };

function chipStyle(chip: OmniChip): CSSProperties {
  return hueChipStyle(chip.kind === 'tag' ? tagHue(chip.label) : KIND_HUE[chip.kind]);
}

function ChipIcon({ chip, type }: { chip: OmniChip; type: OmniType }) {
  const props = { className: 'h-[13px] w-[13px]', strokeWidth: 2, 'aria-hidden': true } as const;
  if (chip.kind === 'date') return <CalendarDays {...props} />;
  if (chip.kind === 'time') return <Clock {...props} />;
  if (chip.kind === 'tag') return <Tag {...props} />;
  if (chip.kind === 'priority') return <Flag {...props} />;
  const Icon = TYPE_ICON[type];
  return <Icon {...props} />;
}

/** `onType` hears every key typed in either field (Home's desk types along). */
export function HomeOmnibox({ parseTask, onType }: { parseTask: (text: string, lists: ReadonlyArray<{ id: string; name: string }>) => ParsedTask; onType?: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // Set while the field is the quick-add field: what the line held when it read as a task.
  const [taskSeed, setTaskSeed] = useState<string | null>(null);
  const renderTaskField = useTaskField();
  const searchRef = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const nav = useRouterNavigation();
  const snapshot = useItemsStore(selectSnapshot);
  const lists = useMemo(() => tasksLists(snapshot).flatMap((group) => group.lists).map((list) => ({ id: list.id, name: baseName(list) })), [snapshot]);

  const read = useMemo(
    () => parseOmnibox(text, { parseTask: (line) => parseTask(line, lists), listName: (id) => lists.find((list) => list.id === id)?.name }),
    [text, lists, parseTask],
  );

  const search = () => useUIStore.getState().openPalette(text.trim());

  const create = async () => {
    if (read.mode !== 'create' || busy) return;
    setBusy(true);
    try {
      const made = await createFromOmnibox(read);
      setText('');
      if (made) void (made.type === 'folder' ? nav.goToDrive(made.id) : nav.goToItem(made.id));
      else toastInfo(`Added “${read.title}”`);
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not create it');
    } finally {
      setBusy(false);
    }
  };

  const onChange = (value: string) => {
    setText(value);
    const rest = renderTaskField ? taskLineRest(value) : null;
    if (rest !== null) setTaskSeed(rest);
  };

  // Back from the task field: the search field takes focus again.
  const wasTask = useRef(false);
  useEffect(() => {
    if (taskSeed === null && wasTask.current) searchRef.current?.focus();
    wasTask.current = taskSeed !== null;
  }, [taskSeed]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.shiftKey || read.mode === 'search') search();
    else void create();
  };

  if (renderTaskField && taskSeed !== null) {
    return renderTaskField({
      seed: taskSeed,
      onExit: () => {
        setTaskSeed(null);
        setText('');
      },
      onAdded: () => {
        setTaskSeed(null);
        setText('');
        toastInfo('Task added');
      },
    });
  }

  return (
    <div className="flex flex-col gap-2.5" onInput={onType}>
      <label htmlFor={fieldId} className="sr-only">
        Search or create
      </label>
      <div className="flex h-14 items-center gap-3 rounded-[18px] border border-[var(--coral-line)] bg-[var(--paper)] pl-[18px] pr-2.5 shadow-[var(--shadow-pill)] focus-within:ring-4 focus-within:ring-[var(--coral-soft)]">
        {read.mode === 'create' ? (
          <Plus className="h-5 w-5 flex-none text-[var(--coral-ink)]" strokeWidth={2} aria-hidden="true" />
        ) : (
          <Search className="h-5 w-5 flex-none text-[var(--ink-2)]" strokeWidth={1.8} aria-hidden="true" />
        )}
        <input
          id={fieldId}
          ref={searchRef}
          data-testid="omnibox"
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search, or create: task Call plumber fri #renovation !high"
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-base text-[var(--ink)] caret-[var(--coral)] outline-none placeholder:text-[var(--ink-2)]"
        />
        <kbd className="[@media(hover:none)]:hidden rounded-md border border-[var(--line-2)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--ink-2)]">⌘K</kbd>
      </div>
      <div className="flex min-h-[26px] flex-wrap items-center gap-2 pl-1 text-[12.5px] text-[var(--ink-2)]">
        {read.mode === 'create' ? (
          <>
            <span>Creates</span>
            <ul aria-label="What will be created" className="m-0 flex list-none flex-wrap gap-2 p-0">
              {read.chips.map((chip) => (
                <li key={`${chip.kind}-${chip.label}`} data-testid="omni-chip" style={chipStyle(chip)} className="inline-flex h-[26px] items-center gap-[5px] rounded-full px-2.5 text-[12.5px] font-semibold">
                  <ChipIcon chip={chip} type={read.type} />
                  {chip.label}
                </li>
              ))}
            </ul>
            <span className="flex-1" />
            <span>↵ Create · ⇧↵ Search instead</span>
          </>
        ) : (
          <span>{text.trim() === '' ? 'Start with task, page, board, base or folder to create it from here.' : '↵ Search everything'}</span>
        )}
      </div>
    </div>
  );
}
