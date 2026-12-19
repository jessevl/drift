/**
 * @file pickerTitle.ts
 * @description The destination picker's title and button verb, shared by the picker and its loading shell.
 * Used by: PickerShell, DestinationPicker.
 */
import type { PickerMode } from '@/stores/destinationPickerStore';
import type { ItemType } from '@/generated/itemTypes';
import { shownName } from './registry';

interface TitleInput {
  mode: PickerMode;
  title: string;
  items: readonly { name: string; type: ItemType }[];
  files: readonly { name: string }[];
  taskIds: readonly string[];
}

/** The verb on the dialog's button. */
export function pickerVerb(mode: PickerMode): string {
  return mode === 'choose' ? 'Choose' : mode === 'upload' ? 'Add' : mode === 'copy' ? 'Copy' : 'Move';
}

/** The dialog's title: what goes where ("Move “Budget.pdf” to…"; a native extension is not shown). Task names are the picker's to give; the shell counts them. */
export function pickerTitle({ mode, title, items, files, taskIds }: TitleInput): string {
  if (mode === 'choose') return title;
  if (mode === 'tasks') return taskIds.length === 1 ? 'Move 1 task to…' : `Move ${taskIds.length} tasks to…`;
  if (mode === 'upload') return `Add ${files.length === 1 && files[0] ? `“${files[0].name}”` : `${files.length} files`} to…`;
  return `${pickerVerb(mode)} ${items.length === 1 && items[0] ? `“${shownName(items[0].name, items[0].type)}”` : `${items.length} items`} to…`;
}
