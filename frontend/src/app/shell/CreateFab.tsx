/**
 * @file CreateFab.tsx
 * @description The coral create button in the phone's tab bar (the desktop has add buttons in the docked bar), drawn by Frameer's PhoneCreateButton. A tap opens the create sheet (where, then what); in Tasks it opens the new-task sheet straight away. A long press adds the last thing made with the sheet again, in the same place, without the sheet (it opens the sheet when there is nothing to repeat).
 * Based on planneer@a73f6b2:frontend/src/components/layout/FloatingActionBar.tsx (the create button)
 *
 * Used by: the app shell.
 */
import { PhoneCreateButton } from '@frameer/shell/PhoneCreateButton';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { mainActionDisplay, mainActionOf } from './createActions';
import { useCreate } from './useCreate';

export function CreateFab() {
  const { run, runAgain, view } = useCreate();
  const open = useCreateSheetStore((s) => s.open);
  const main = mainActionDisplay(view);

  return (
    <PhoneCreateButton
      label={view === 'tasks' ? main.label : 'Add'}
      open={open}
      opensDialog
      onPress={() => {
        if (view === 'tasks') void run(mainActionOf('tasks'));
        else useCreateSheetStore.getState().show();
      }}
      onLongPress={() => {
        if (!runAgain()) useCreateSheetStore.getState().show();
      }}
    />
  );
}
