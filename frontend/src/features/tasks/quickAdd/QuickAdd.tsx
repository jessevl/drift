/**
 * @file QuickAdd.tsx
 * @description The quick-add field at the top of the task views: a 56 px field with the coral-line border and a soft coral ring at rest (it is the view's main action), stronger while focused ("Add a task, e.g. "Order skirting boards Friday #renovation"", shortcut N). As you type, a finished word that reads as a date, priority, list or tag leaves the text and becomes a chip inside the field (see `chips.ts`); Backspace in an empty field turns the last chip back into text. A line under it says where the task lands: "Lands in <list> · date · priority". Suggestions for the token being typed open under it.
 * Based on planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx (the inline token handling)
 *
 * N focuses the field from anywhere on the page that is not a text field. The task goes to the list the view is for (the
 * Inbox on the landing views) unless the line names another.
 * Used by: the tasks landing and the task list view.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import { ChevronDown, CornerDownLeft, Flag, CalendarDays, Clock, Plus, Repeat, User } from '@/items/icons/lucide';
import dayjs from 'dayjs';
import { useNavigate } from '@tanstack/react-router';
import { toastInfo } from '@frameer/components';
import { getCurrentUserId } from '@/api/client';
import { hrefOf } from '@/items/hrefs';
import { groupedToast, registerTaskUndo } from '@/stores/tasksUndo';
import { baseName } from '@/items/registry';
import { getTodayISO } from '@/lib/dateUtils';
import { getUniqueTags } from '@/lib/tagUtils';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { tasksLists } from '@/stores/selectors/lists';
import { openTaskInPanel, type CreateDefaults } from '@/stores/taskUiStore';
import { useTaskList, useTasksStore } from '@/stores/tasksStore';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { useTaskListDoc } from '@/stores/taskListDocStore';
import { useWorkspaceMembers } from '../useWorkspaceMembers';
import { forgetSection, lastSectionOf, rememberSection } from './lastSection';
import { isTaskDrawn, isTaskInView, glowTask } from '../taskReveal';
import { PastedLines } from './PastedLines';
import { pastedLines } from './pastedLines';
import { useKeyToFocus } from '../useKeyToFocus';
import { useInbox, useTaskLists } from '../useTaskLists';
import { countActiveFilters, filterToDefaults, type TaskFilterOptions } from '../viewConfig';
import { chipLabel, chipLine, commitChips, previewParts, unchipLast, type QuickChip } from './chips';
import { cycleListId } from './cycleList';
import { localeDayFirst } from './naturalPhrases';
import { parseQuickAdd, type QuickAdd as ParsedQuickAdd, type QuickAddExtra } from './parseQuickAdd';
import { TokenInput } from './TokenInput';

interface QuickAddProps {
  /** What a task made here starts with: the list of this view, a date, a section. */
  defaults?: CreateDefaults;
  /** The active filters; a task made here takes what keeps it visible (tags, a single priority). */
  filters?: TaskFilterOptions | undefined;
  /** Home's omnibox: what the line starts with (finished words become chips), and a mode chip that leads the field. */
  seed?: string;
  lead?: ReactNode;
  autoFocus?: boolean;
  /** Backspace in an emptied field with no chips left: the host takes the field back (Home returns to search). */
  onExit?: () => void;
  /** A task was added. */
  onAdded?: () => void;
}

/** The id of the Inbox as soon as the items snapshot has it, or undefined after `timeoutMs`. */
function waitForInbox(timeoutMs: number): Promise<string | undefined> {
  const found = () => tasksLists(selectSnapshot(useItemsStore.getState())).flatMap((group) => group.lists).find((list) => list.system === 'inbox')?.id;
  const now = found();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (id: string | undefined) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(id);
    };
    const unsubscribe = useItemsStore.subscribe(() => {
      const id = found();
      if (id) finish(id);
    });
    const timer = setTimeout(() => finish(found()), timeoutMs);
  });
}

/** A date in numbers follows the order of the person's locale ("13/12" in nl and en-GB is 13 December). */
const DAY_FIRST = localeDayFirst();

const PLACEHOLDER = 'Add a task, e.g. "Order skirting boards Friday #renovation"';
/** Short enough for a phone's width: the long one is cut off there. */
const PLACEHOLDER_SHORT = 'Add a task, e.g. "Milk Friday"';

const CHIP_TONE: Record<QuickChip['kind'], string> = {
  assignee: 'bg-[var(--paper-3)] text-[var(--ink)]',
  section: 'bg-[color-mix(in_srgb,var(--color-amber-500)_16%,transparent)] text-[var(--color-amber-800)] dark:text-[var(--color-amber-300)]',
  time: 'bg-[color-mix(in_srgb,var(--color-blue-500)_14%,transparent)] text-[var(--color-blue-700)] dark:text-[var(--color-blue-300)]',
  duration: 'bg-[var(--paper-3)] text-[var(--ink-2)]',
  date: 'bg-[color-mix(in_srgb,var(--color-blue-500)_14%,transparent)] text-[var(--color-blue-700)] dark:text-[var(--color-blue-300)]',
  tag: 'bg-[color-mix(in_srgb,var(--color-amber-500)_16%,transparent)] text-[var(--color-amber-800)] dark:text-[var(--color-amber-300)]',
  list: 'bg-[color-mix(in_srgb,var(--color-amber-500)_16%,transparent)] text-[var(--color-amber-800)] dark:text-[var(--color-amber-300)]',
  priority: 'bg-[var(--coral-soft)] text-[var(--coral-ink)]',
  repeat: 'bg-[color-mix(in_srgb,var(--color-blue-500)_14%,transparent)] text-[var(--color-blue-700)] dark:text-[var(--color-blue-300)]',
};

function ChipGlyph({ kind }: { kind: QuickChip['kind'] }) {
  if (kind === 'time' || kind === 'duration') return <Clock className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />;
  if (kind === 'repeat') return <Repeat className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />;
  if (kind === 'date') return <CalendarDays className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />;
  if (kind === 'assignee') return <User className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />;
  if (kind === 'priority') return <Flag className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />;
  return <span className="h-2 w-2 rounded-full bg-current" aria-hidden="true" />;
}

export function QuickAdd({ defaults = {}, filters, seed, lead, autoFocus, onExit, onAdded }: QuickAddProps) {
  const lists = useTaskLists();
  const isMobile = useIsMobile();
  // A seed's finished words become chips at once; the trailing space finishes the last one.
  const [start] = useState(() => (seed ? commitChips({ chips: [], value: `${seed.trimStart()} ` }, lists.map((l) => ({ id: l.id, name: baseName(l) }))) : { chips: [], value: '' }));
  const [text, setText] = useState(start.value);
  const [chips, setChips] = useState<QuickChip[]>(start.chips);
  // Several lines pasted at once, waiting for "Add N tasks".
  const [pasted, setPasted] = useState<string[] | null>(null);
  // The list Tab picked; a #list word in the line still wins.
  const [picked, setPicked] = useState<string | undefined>();
  // The section menu of the Lands-in line (anchored on its button); choosing writes the per-list memory, `remembered` makes the field read it again.
  const [sectionMenu, setSectionMenu] = useState<PanelAnchor | null>(null);
  const [, setRemembered] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // The menu hands focus back to its button as it closes (in the cleanup of the commit that removes it); what is being typed is the line, so it takes focus in that commit's effects, after the hand-back.
  const menuWasOpen = useRef(false);
  useEffect(() => {
    if (menuWasOpen.current && sectionMenu === null) input.current?.focus();
    menuWasOpen.current = sectionMenu !== null;
  }, [sectionMenu]);
  const navigate = useNavigate();
  const inbox = useInbox();
  const tasks = useTaskList();
  const addTask = useTasksStore((s) => s.addTask);

  useKeyToFocus('n', input);

  const quickLists = useMemo(() => lists.map((l) => ({ id: l.id, name: baseName(l) })), [lists]);
  // People and sections are fetched only once the line uses `@` or `/`.
  const wantsPeople = text.includes('@') || chips.some((c) => c.kind === 'assignee');
  const wantsSections = text.includes('/') || chips.some((c) => c.kind === 'section') || (pasted?.some((l) => l.includes('/')) ?? false);
  const memberMap = useWorkspaceMembers(wantsPeople || (pasted?.some((l) => l.includes('@')) ?? false));
  const sectionList = defaults.list ?? picked ?? inbox?.id;
  // Inside a list, the next task goes to the section quick add last used in that list (remembered across sessions), else "No section".
  const sticky = defaults.list && !defaults.sectionId ? lastSectionOf(defaults.list) : undefined;
  const sectionDoc = useTaskListDoc(wantsSections || defaults.list ? sectionList : undefined);
  const stickyHere = sticky && sectionDoc?.sections.some((s) => s.id === sticky) ? sticky : undefined;
  const extra = useMemo<QuickAddExtra>(
    () => ({
      members: [...memberMap.values()].map((m) => ({ id: m.user, name: m.name || m.email })),
      sections: sectionList ? (sectionDoc?.sections ?? []).map((s) => ({ id: s.id, name: s.name, list: sectionList })) : [],
      defaultList: sectionList,
      dayFirst: DAY_FIRST,
    }),
    [memberMap, sectionDoc, sectionList],
  );
  const tags = useMemo(() => getUniqueTags(tasks), [tasks]);
  const line = chipLine(chips, text);
  const parsed = useMemo(() => parseQuickAdd(line, quickLists, extra), [line, quickLists, extra]);

  const onTextChange = (value: string) => {
    const next = commitChips({ chips, value }, quickLists, extra);
    setChips(next.chips);
    setText(next.value);
  };
  const removeLastChip = () => {
    if (chips.length === 0 && text === '' && onExit) {
      onExit();
      return;
    }
    const next = unchipLast({ chips, value: text });
    setChips(next.chips);
    setText(next.value);
  };

  const targetList = parsed.list ?? picked ?? defaults.list ?? inbox?.id;
  const targetItem = lists.find((l) => l.id === targetList);
  const cycleTarget = (backwards: boolean) => {
    if (!line) return false;
    const next = cycleListId(lists.map((l) => l.id), targetList, backwards);
    if (next) setPicked(next);
    return next !== undefined;
  };
  const fromFilters = filters ? filterToDefaults(filters, getTodayISO(), getCurrentUserId() ?? '') : {};
  const preview = previewParts(parsed.sectionId || !stickyHere || targetList !== defaults.list ? parsed : { ...parsed, sectionId: stickyHere }, targetItem ? baseName(targetItem) : 'Inbox', defaults.dueDate ?? fromFilters.dueDate, extra, tags);

  // The section of the Lands-in line is a button (one tap picks another and is remembered for the list). With sections and no choice made yet it says "no section · change", so the top of the list is a visible default.
  const canPickSection = preview.section === true && targetList === sectionList && !defaults.sectionId && !parsed.sectionId && (sectionDoc?.sections.length ?? 0) > 0;
  const sectionButton = canPickSection ? (
    <button
      type="button"
      data-testid="quick-add-section"
      aria-haspopup="menu"
      onClick={(event) => setSectionMenu(anchorOf(event.currentTarget))}
      className="relative inline-flex flex-shrink-0 items-center gap-0.5 rounded font-semibold text-[var(--ink)] outline-none before:absolute before:-inset-x-1 before:-inset-y-1 before:content-[''] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] [@media(pointer:coarse)]:before:-inset-y-3.5"
    >
      {preview.rest[0]}
      {stickyHere ? '' : ' · change'}
      <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
    </button>
  ) : null;
  const pickSection = (id: string | undefined) => {
    if (!sectionList) return;
    if (id) rememberSection(sectionList, id);
    else forgetSection(sectionList);
    setRemembered((n) => n + 1);
  };

  /** What a parsed line becomes as a task: the chips and the words win over what the view gives. */
  const taskFrom = (p: ParsedQuickAdd, list: string) => {
    const defaultTags = (defaults.tag ?? fromFilters.tag ?? '').split(',').map((t) => t.trim()).filter(Boolean);
    const tag = [...new Set([...p.tags, ...defaultTags])].join(', ');
    // A time with no day means today.
    const dueDate = p.dueDate ?? defaults.dueDate ?? fromFilters.dueDate ?? (p.dueTime === undefined ? undefined : getTodayISO());
    return {
      list,
      title: p.title,
      dueDate,
      dueTime: dueDate ? p.dueTime : undefined,
      durationMinutes: p.durationMinutes,
      priority: p.priority ?? defaults.priority ?? fromFilters.priority,
      assignee: p.assignee ?? fromFilters.assignee,
      sectionId: p.sectionId ?? (list !== defaults.list ? undefined : (defaults.sectionId ?? stickyHere)),
      tag: tag || undefined,
      recurrence: p.recurrence,
    };
  };

  const listOrWait = async (named: string | undefined) => {
    // The lists arrive with the first sync: wait for the Inbox a moment (Home's omnibox can be used within moments of opening).
    const list = named ?? (await waitForInbox(5000));
    if (!list) toastInfo('Your task lists are still loading. Try again in a moment.');
    return list;
  };

  /** Show: scrolls to the new row and lets it glow; from another view it opens the list first, and opens the task when the row never appears (a filter hides it). */
  const showTask = async (id: string, href: string, here: boolean) => {
    if (!here) await navigate({ to: href });
    if (!(await glowTask(id))) openTaskInPanel(id);
  };

  /** A task that landed out of sight says where it went, with Show and Undo (another list, another day, a filtered-out one, a far section of this list); in a view across lists one it draws further down is scrolled to and lit instead. */
  const confirmIfHidden = (id: string, list: string, dueDate: string | undefined, sectionId: string | undefined, dueTime?: number) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (isTaskInView(id)) return;
        // A view across lists (All tasks grouped by list, Upcoming) has the row but far down its group: go to it and light it, as Show
        // does. In the list's own view a far section keeps the toast with Show, so the next line is typed where you are.
        if (!defaults.list && isTaskDrawn(id)) {
          void glowTask(id);
          return;
        }
        const target = lists.find((l) => l.id === list);
        const sectionName = sectionId && list === sectionList ? sectionDoc?.sections.find((s) => s.id === sectionId)?.name : undefined;
        const where = `${target ? baseName(target) : 'Inbox'}${sectionName ? ` · ${sectionName}` : ''}${dueDate ? ` · ${dayjs(dueDate).format('ddd D MMM')}${dueTime === undefined ? '' : `, ${String(Math.floor(dueTime / 60)).padStart(2, '0')}:${String(dueTime % 60).padStart(2, '0')}`}` : ''}`;
        // In a filtered view the task is where the view looks, but the filter hides it: say that, not where it went.
        const filtered = filters !== undefined && countActiveFilters({ filters, showCompleted: false }) > 0 && (!defaults.list || list === defaults.list);
        // Several adds in a row are one toast that counts ("3 tasks added"), with one Undo.
        groupedToast('added', registerTaskUndo(() => useTasksStore.getState().discardTask(id)), (n) => {
          if (n > 1) return { message: `${n} tasks added`, duration: 6000 };
          return {
            message: filtered ? `Added to ${where}, hidden by this view's filter` : `Added to ${where}`,
            action: { label: 'Show', onClick: () => void showTask(id, target ? hrefOf(target) : '/tasks/inbox', list === defaults.list) },
            duration: 6000,
          };
        });
      }),
    );
  };

  // Enter pressed twice before the first add has finished (a slow device, a held key) must not make two tasks.
  const submitting = useRef(false);
  const submit = async () => {
    if (!line || submitting.current) return;
    submitting.current = true;
    try {
      await submitLine();
    } finally {
      submitting.current = false;
    }
  };
  const submitLine = async () => {
    const list = await listOrWait(targetList);
    if (!list) return;
    const made = taskFrom(parsed, list);
    const id = await addTask(made);
    if (id) {
      rememberSection(list, made.sectionId);
      confirmIfHidden(id, list, made.dueDate, made.sectionId, made.dueTime);
      setText('');
      setChips([]);
      setPicked(undefined);
      onAdded?.();
    }
  };

  /** Pasted lines: each is a task with its own words read, in the list the view is for. */
  const submitPasted = async () => {
    if (!pasted) return;
    const base = picked ?? defaults.list ?? inbox?.id;
    const inputs = [];
    for (const raw of pasted) {
      const p = parseQuickAdd(raw, quickLists, extra);
      const list = await listOrWait(p.list ?? base);
      if (!list) return;
      inputs.push(taskFrom(p, list));
    }
    setPasted(null);
    const ids = await useTasksStore.getState().addTasks(inputs);
    if (ids.length > 0) onAdded?.();
  };

  return (
    <div className="relative">
      <div className="relative flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[18px] border border-[var(--coral-line)] bg-[var(--paper)] px-4 py-2 text-sm shadow-[0_0_0_4px_color-mix(in_srgb,var(--coral)_8%,transparent)] focus-within:border-[1.5px] focus-within:border-[var(--focus-ring)] focus-within:shadow-[0_0_0_5px_color-mix(in_srgb,var(--coral)_14%,transparent)]">
        <Plus className="h-[18px] w-[18px] flex-shrink-0 text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
        {lead}
        {chips.map((chip) => (
          <span key={chip.raw} data-testid="quick-chip" className={`inline-flex h-7 items-center gap-1.5 rounded-[9px] px-2.5 text-sm font-semibold ${CHIP_TONE[chip.kind]}`}>
            <ChipGlyph kind={chip.kind} />
            {chipLabel(chip, parsed, quickLists, extra)}
          </span>
        ))}
        <TokenInput
          value={text}
          onValueChange={onTextChange}
          onSubmit={() => void submit()}
          lists={quickLists}
          tags={tags}
          extra={extra}
          onPaste={(clipboard) => {
            const lines = pastedLines(clipboard);
            if (!lines) return false;
            setPasted(lines);
            return true;
          }}
          placeholder={chips.length === 0 ? (isMobile ? PLACEHOLDER_SHORT : PLACEHOLDER) : ''}
          label="Add a task"
          autoFocus={autoFocus}
          inputRef={input}
          listTop="calc(100% + 6px)"
          onEscape={() => input.current?.blur()}
          onBackspaceEmpty={removeLastChip}
          onTab={cycleTarget}
          className="min-h-11 min-w-[8rem] flex-1 self-stretch bg-transparent text-[15px] text-[var(--ink)] caret-[var(--coral)] outline-none placeholder:text-[var(--ink-3)]"
        />
        <span className="flex flex-shrink-0 items-center gap-1 text-xs text-[var(--ink-2)]" aria-hidden="true">
          {line ? (
            <>
              <CornerDownLeft className="h-3.5 w-3.5" strokeWidth={1.8} /> Add
            </>
          ) : (
            <kbd className="[@media(hover:none)]:hidden rounded-md border border-[var(--line-2)] px-1.5 py-px font-mono text-[11.5px] font-medium">N</kbd>
          )}
        </span>
      </div>

      {sectionMenu ? (
        <FloatingPanel anchor={sectionMenu} onClose={() => setSectionMenu(null)} label="Choose a section" sheet={isMobile}>
          <div className="w-[220px]">
            <MenuList
              onDone={() => setSectionMenu(null)}
              entries={[
                { id: 'none', label: 'No section', checked: !stickyHere, onSelect: () => pickSection(undefined) },
                ...(sectionDoc?.sections ?? []).map((section) => ({ id: section.id, label: section.name, checked: section.id === stickyHere, onSelect: () => pickSection(section.id) })),
              ]}
            />
          </div>
        </FloatingPanel>
      ) : null}

      {pasted ? (
        <PastedLines
          lines={pasted}
          listName={targetItem ? baseName(targetItem) : 'Inbox'}
          onAdd={() => void submitPasted()}
          onCancel={() => {
            setPasted(null);
            input.current?.focus();
          }}
        />
      ) : null}

      {/* The line has its own fixed 16 px row, empty at rest, so typing never pushes the view below it (its parents keep a 6 px gap, the row makes up the rest) (the Home omnibox floats and needs none). A phone holds no row at rest: the keyboard covers what is below once typing starts, and the first task stays higher. */}
      {!pasted && (line || (!lead && !isMobile)) ? (
        <p data-testid="quick-add-lands" className="mt-1.5 flex h-4 items-center gap-x-1.5 whitespace-nowrap text-xs text-[var(--ink-2)]" aria-live="polite">
          {line ? (
            <>
              <CornerDownLeft className="h-3.5 w-3.5 flex-shrink-0 text-[var(--ink-3)]" strokeWidth={1.8} aria-hidden="true" />
              <span className="min-w-0 truncate">
                Lands in <strong className="font-semibold text-[var(--ink)]">{preview.list}</strong>
                {sectionButton ? null : preview.rest.map((part) => ` · ${part}`).join('')}
              </span>
              {sectionButton ? (
                <>
                  <span aria-hidden="true">·</span>
                  {sectionButton}
                  {preview.rest.length > 1 ? <span className="min-w-0 truncate">{preview.rest.slice(1).map((part) => ` · ${part}`).join('')}</span> : null}
                </>
              ) : null}
              {parsed.unread ? (
                <span data-testid="quick-add-unread" className="flex-shrink-0 text-[var(--ink-2)]">
                  · not understood: {parsed.unread.map((w) => `“${w}”`).join(', ')}
                </span>
              ) : null}
              <span className="ml-auto flex flex-shrink-0 gap-3 text-[var(--ink-2)] [@media(hover:none)]:hidden">
                {lists.length > 1 ? <span>⇥ change list</span> : null}
                {chips.length > 0 ? <span>⌫ remove a chip</span> : null}
                {chips.length === 0 && onExit ? <span>⌫ on empty: back to search</span> : null}
              </span>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
