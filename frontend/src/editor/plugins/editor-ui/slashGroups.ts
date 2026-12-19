/**
 * @file slashGroups.ts
 * @description The grouping rule of the slash menu's list (pure): a group label shows where the group changes, and only while nothing is typed. Also the tints of the entries whose tile is coloured.
 *
 * Used by: SlashList, page-editor's slash menu.
 */
import type { HueName } from '@frameer/lib/hues';

/** The group labels to draw before each row: none while searching (the list is one ranked run), else one wherever the group changes. */
export function headingsFor(groups: readonly (string | undefined)[], searching: boolean): (string | null)[] {
  return groups.map((group, index) => (searching ? null : index === 0 || group !== groups[index - 1] ? (group ?? '') : null));
}

/** The entries whose tile takes a hue (the rest are neutral), by block type. */
export const SLASH_TINT: Readonly<Record<string, HueName>> = { TodoList: 'green', EmbedBase: 'teal', NewWhiteboard: 'purple', SmartFolder: 'gray' };
