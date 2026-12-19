/**
 * @file DocxModeMenu.tsx
 * @description The Word editor's mode in the docked bar: a bordered dropdown naming the mode (Editing, Suggesting, Viewing) with its icon, bound to the editor's `editingMode` command; each mode says what it does, and the menu's Review part steps through the tracked changes and accepts or rejects them. Suggesting tints the button in the green of tracked insertions, so the mode is plain at a glance.
 * Used by: DocxPane (portalled into the bar's mode slot).
 */
import type { DocxCommandArgs } from '@betteroffice/docx-react';
import type { LineName } from '@frameer/icons/LineIcon';
import type { MenuEntry } from './menuKit';
import { ToolMenu } from './parts';
import { ToolRowContext } from './toolRowContext';
import { useCommandState } from './useCommandState';
import type { DocxStore } from '../boContract';

type Mode = DocxCommandArgs['editingMode']['mode'];

const MODES: Record<Mode, { label: string; icon: LineName; hint: string }> = {
  editing: { label: 'Editing', icon: 'fileedit', hint: 'Edit the document directly' },
  suggesting: { label: 'Suggesting', icon: 'suggest', hint: 'Edits become suggestions' },
  viewing: { label: 'Viewing', icon: 'quickview', hint: 'Read only, no edits' },
};

/** The Review part: step through the tracked changes, accept or reject the one at the selection, or accept them all. */
function reviewEntries(store: DocxStore | null): MenuEntry[] {
  const can = (id: 'reviewPrevious' | 'reviewNext' | 'reviewAccept' | 'reviewReject') => store?.getState(id).enabled ?? false;
  return [
    { id: 'prev', label: 'Previous change', line: 'chevronleft', heading: 'Review', divider: true, keepOpen: true, disabled: !can('reviewPrevious'), onClick: () => void store?.execute('reviewPrevious', null) },
    { id: 'next', label: 'Next change', line: 'chevronright', keepOpen: true, disabled: !can('reviewNext'), onClick: () => void store?.execute('reviewNext', null) },
    { id: 'accept', label: 'Accept change', line: 'check', disabled: !can('reviewAccept'), onClick: () => void store?.execute('reviewAccept', null) },
    { id: 'reject', label: 'Reject change', line: 'close', disabled: !can('reviewReject'), onClick: () => void store?.execute('reviewReject', null) },
    { id: 'acceptall', label: 'Accept all changes', line: 'checkdouble', disabled: !can('reviewNext') && !can('reviewAccept'), onClick: () => void acceptAll(store) },
  ];
}

/** Accepts every tracked change: the whole document selected, then accepted at once. */
async function acceptAll(store: DocxStore | null): Promise<void> {
  if (!store) return;
  await store.execute('selectAll', null);
  await store.execute('reviewAccept', null);
}

export function DocxModeMenu({ store, refocus }: { store: DocxStore | null; refocus: () => void }) {
  const state = useCommandState(store, (s) => s.getState('editingMode'), null);
  const mode: Mode = state?.value ?? 'editing';
  const shown = MODES[mode];
  return (
    <ToolRowContext.Provider value={{ refocus }}>
      <span data-mode={mode} className="[&[data-mode=suggesting]>button]:border-[var(--hue-green-ink)] [&[data-mode=suggesting]>button]:bg-[var(--hue-green-fill)] [&[data-mode=suggesting]>button]:text-[var(--hue-green-ink)]">
        <ToolMenu
          label="Mode"
          width={128}
          disabled={!state?.enabled}
          icon={shown.icon}
          text={shown.label}
          panelClass="w-[296px]"
          entries={() => [
            ...(Object.keys(MODES) as Mode[]).map((key) => ({
              id: key,
              label: MODES[key].label,
              desc: MODES[key].hint,
              line: MODES[key].icon,
              checked: key === mode,
              onClick: () => void store?.execute('editingMode', { mode: key }),
            })),
            ...reviewEntries(store),
          ]}
        />
      </span>
    </ToolRowContext.Provider>
  );
}
