/**
 * @file TaskListPicker.tsx
 * @description The destination picker in its task mode: the same dialog as Move to, filtered to `.dtasks` files. A search box and the task lists under their folders; choosing one and pressing "Move to" sets the `list` of the tasks.
 * Based on planneer@a73f6b2:frontend/src/components/common/MoveToParentPicker.tsx
 *
 * Opened by `destinationPickerStore.requestTasks`, rendered by `DestinationPicker`. A list that already holds all the
 * tasks is shown but cannot be chosen. An Enter pressed in the loading shell runs here as the lists show.
 * Used by: the task menu's "Move to…".
 */
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search } from '@/items/icons/lucide';
import { Modal, ModalFooter } from '@frameer/components';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { tasksLists } from '@/stores/selectors/lists';
import { useTasksStore } from '@/stores/tasksStore';
import { ItemName } from '@/items/ui/ItemName';
import { baseName, shownName } from '@/items/registry';
import { ItemGlyph } from './ItemGlyph';

export function TaskListPicker() {
  const { taskIds, close, query, setQuery } = useDestinationPickerStore();
  const snapshot = useItemsStore(selectSnapshot);
  const tasksById = useTasksStore((s) => s.tasksById);
  const [chosen, setChosen] = useState<string | null>(null);
  // Keys typed into the loading shell (PickerShell) are already the store's query, so the search starts from them.
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  // The dialog's own focus rule runs in a passive effect, which can land after the first paint on a slow machine: keys typed the moment the dialog shows would go to the list underneath. A layout effect focuses the field before the dialog is ever seen.
  // The caret goes after any text carried over from the frame, so the next key adds to it.
  useLayoutEffect(() => {
    const field = searchRef.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);

  const tasks = taskIds.flatMap((id) => tasksById[id] ?? []);
  const needle = query.trim().toLowerCase();
  const groups = useMemo(
    () =>
      tasksLists(snapshot)
        .map((group) => ({ ...group, lists: group.lists.filter((list) => list.name.toLowerCase().includes(needle)) }))
        .filter((group) => group.lists.length > 0),
    [snapshot, needle],
  );

  // The rows the arrows walk: every list that can take the tasks, in the order shown.
  const choices = useMemo(() => groups.flatMap((group) => group.lists).filter((list) => !(tasks.length > 0 && tasks.every((t) => t.list === list.id))), [groups, tasks]);
  const highlighted = choices[Math.min(active, choices.length - 1)];
  const chosenList = chosen ? snapshot.byId[chosen] : undefined;
  const submit = (target = chosenList) => {
    if (!target) return;
    const moving = tasks.filter((t) => t.list !== target.id).map((t) => t.id);
    if (moving.length > 0) {
      useTasksStore.getState().moveTasksToList(moving, target.id, undefined, baseName(target));
    }
    close();
  };

  // An Enter held while the chunk loaded: the lists are filtered at once, so it runs as the picker shows, or is dropped when nothing can take the tasks.
  const heldEnter = useDestinationPickerStore((s) => s.heldEnter);
  const runHeldEnter = useEffectEvent(() => {
    if (useDestinationPickerStore.getState().takeHeldEnter() && highlighted) submit(highlighted);
  });
  useEffect(() => {
    if (heldEnter) runHeldEnter();
  }, [heldEnter]);

  const title = tasks.length === 1 && tasks[0] ? `Move “${tasks[0].title}” to…` : `Move ${tasks.length} tasks to…`;

  return (
    <Modal
      isOpen
      onClose={close}
      title={title}
      size="md"
      mobileFullScreen={false}
      footer={<ModalFooter onCancel={close} onSubmit={() => submit()} submitLabel={chosenList ? `Move to ${chosenList.name}` : 'Move here'} submitDisabled={!chosenList} />}
    >
      <div className="flex flex-col gap-3">
        <label className="relative block">
          <span className="sr-only">Search task lists</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
          <input
            // Also marked for the dialog's own opening rule, which would otherwise pick the first control, the close button.
            ref={searchRef}
            data-autofocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (choices.length === 0) return;
                setActive((current) => (Math.min(current, choices.length - 1) + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
              } else if (event.key === 'Enter' && highlighted) {
                event.preventDefault();
                event.stopPropagation();
                submit(highlighted);
              }
            }}
            placeholder="Search task lists"
            className="h-10 w-full rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] pl-9 pr-3 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          />
        </label>
        <div className="flex max-h-[320px] min-h-[160px] flex-col gap-2 overflow-y-auto">
          {groups.length === 0 ? <p className="px-2 py-6 text-center text-sm text-[var(--ink-2)]">No task list matches “{query.trim()}”.</p> : null}
          {groups.map((group) => (
            <section key={group.folder?.id ?? 'root'} aria-label={group.folder ? shownName(group.folder.name, group.folder.type) : 'Task lists'}>
              {group.folder ? <h3 className="px-2 pb-1 text-xs text-[var(--ink-2)]">{shownName(group.folder.name, group.folder.type)}</h3> : null}
              <ul className="flex flex-col gap-0.5">
                {group.lists.map((list) => {
                  const already = tasks.length > 0 && tasks.every((t) => t.list === list.id);
                  return (
                    <li key={list.id}>
                      <button
                        type="button"
                        aria-pressed={chosen === list.id}
                        disabled={already}
                        title={already ? 'Already in this list' : undefined}
                        onClick={() => {
                          setChosen(list.id);
                          setActive(Math.max(0, choices.indexOf(list)));
                        }}
                        data-highlighted={highlighted?.id === list.id ? 'true' : undefined}
                        className={`flex h-9 w-full items-center gap-2 rounded-[var(--radius-tree)] px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45 ${
                          highlighted?.id === list.id && chosen !== list.id ? 'bg-[var(--coral-soft)] ' : ''
                        }${chosen === list.id ? 'bg-[var(--coral-soft)] font-medium text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : 'text-[var(--ink)] enabled:hover:bg-[var(--hover)]'
                        }`}
                      >
                        <ItemGlyph item={list} size="sm" />
                        <ItemName name={list.name} type={list.type} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}
