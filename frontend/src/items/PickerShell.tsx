/**
 * @file PickerShell.tsx
 * @description What the destination picker shows while its chunk is still loading, and the search field it shares with the picker. The shell is the same dialog with a live search field and "Loading folders…": what is typed goes into the picker's store and is still there when the picker replaces the shell, and the shell has no choice to confirm, so an early Enter moves nothing here: it is held in the store, and the picker runs it once it has the results for what was typed.
 * Used by: ItemOverlays (the loading shell), DestinationPicker, TaskListPicker.
 */
import type { KeyboardEvent } from 'react';
import { Modal, ModalFooter } from '@frameer/components';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { Search } from '@/items/icons/lucide';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { pickerTitle, pickerVerb } from './pickerTitle';
import { FloatingPanel } from './ui/FloatingPanel';

/** The search field: its text is the store's, and on a desktop it takes the focus as the dialog opens (not on a phone, where that raises the keyboard). */
export function PickerSearch({ label, onEnter }: { label: string; onEnter?: () => void }) {
  const query = useDestinationPickerStore((s) => s.query);
  const setQuery = useDestinationPickerStore((s) => s.setQuery);
  const phone = useIsMobile();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onEnter?.();
  };
  return (
    <label className="relative block">
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
        // The shell's field is replaced by the picker's while keys are typed: the caret goes back to the end of the text.
        onFocus={(event) => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
        data-autofocus={phone ? undefined : true}
        placeholder={label}
        className={`w-full rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] pl-9 pr-3 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${phone ? 'h-11' : 'h-10'}`}
      />
    </label>
  );
}

/** The picker's dialog before its chunk has loaded. */
export function PickerShell() {
  const state = useDestinationPickerStore();
  const holdEnter = useDestinationPickerStore((s) => s.holdEnter);
  const phone = useIsMobile();
  if (!state.open) return null;
  const tasks = state.mode === 'tasks';
  const title = pickerTitle(state);
  const body = (
    <>
      <PickerSearch label={tasks ? 'Search task lists' : 'Search folders'} onEnter={holdEnter} />
      <ul aria-label={tasks ? 'Task lists' : 'Folders'} aria-busy="true" className="flex min-h-[160px] flex-col">
        <li className="px-2 py-6 text-center text-sm text-[var(--ink-2)]">{tasks ? 'Loading task lists…' : 'Loading folders…'}</li>
      </ul>
    </>
  );
  const footer = <ModalFooter onCancel={state.close} onSubmit={() => undefined} submitLabel={`${pickerVerb(state.mode)} here`} submitDisabled />;
  if (phone) {
    return (
      <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={state.close} label={title} sheet autoFocus={false} header={<p className="text-base font-semibold">{title}</p>}>
        {body}
        {footer}
      </FloatingPanel>
    );
  }
  return (
    <Modal isOpen onClose={state.close} title={title} titleStyle={tasks ? 'kicker' : 'heading'} size="md" mobileFullScreen={false} footer={footer}>
      <div className="flex flex-col gap-3">{body}</div>
    </Modal>
  );
}
