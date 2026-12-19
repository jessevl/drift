/**
 * @file shortcuts.tsx
 * @description The keyboard shortcuts sheet: every shortcut the app has, in groups, drawn by Frameer's ShortcutList (the page's header carries the three clay keycaps). The rows are Drift's; a chord is an inner array, drawn as keycaps joined by "+".
 *
 * The list holds only shortcuts that exist; add a line here in the step that adds a shortcut.
 * `KeyboardSettings` is Settings › Keyboard: the same rows, each group on one card of Frameer's settings kit, as in Harbour.
 * Used by: the shortcuts overlay (`?`) and the settings page (Keyboard).
 */
import { ShortcutList } from '@frameer/components/ui/ShortcutSheet';
import { MOD_KEY } from '@frameer/lib/shortcuts';
import { Group } from '@frameer/settings';
import type { ShortcutRow } from '@frameer/lib/shortcuts';

const MAC = MOD_KEY === '⌘';

const ROWS: readonly ShortcutRow[] = [
  { group: 'Everywhere', keys: [[MOD_KEY, 'K']], label: 'Open search and commands' },
  { group: 'Everywhere', keys: ['?'], label: 'Show this sheet' },
  { group: 'Everywhere', keys: [[MOD_KEY, 'Shift', 'N']], label: 'New folder, then name it' },
  { group: 'Everywhere', keys: ['N'], label: 'Add a task (in task views)' },
  { group: 'Everywhere', keys: [[MOD_KEY, '\\']], label: 'Show or hide the sidebar' },
  { group: 'Everywhere', keys: [[MOD_KEY, 'Shift', '\\']], label: 'Full window: hide the sidebar and the side panel' },
  { group: 'Lists and the drive', keys: ['↑ ↓'], label: 'Move through items' },
  { group: 'Lists and the drive', keys: [['Shift', '↑ ↓']], label: 'Select a range' },
  { group: 'Lists and the drive', keys: ['Enter'], label: 'Open the item' },
  { group: 'Lists and the drive', keys: ['F2'], label: 'Rename' },
  { group: 'Lists and the drive', keys: ['Delete'], label: 'Move to the trash' },
  { group: 'Lists and the drive', keys: [[MOD_KEY, 'A']], label: 'Select all' },
  { group: 'Lists and the drive', keys: [[MOD_KEY, 'C']], label: 'Copy' },
  { group: 'Lists and the drive', keys: [[MOD_KEY, 'X']], label: 'Cut' },
  { group: 'Lists and the drive', keys: [[MOD_KEY, 'V']], label: 'Paste into this folder' },
  { group: 'Lists and the drive', keys: ['Esc'], label: 'Clear the selection' },
  { group: 'Task lists', keys: ['J K'], label: 'Move between tasks (or ↑ ↓)' },
  { group: 'Task lists', keys: [['Shift', 'J K']], label: 'Select a range (or Shift ↑ ↓); Esc lets go' },
  { group: 'Task lists', keys: ['Enter'], label: 'Open the task (or E)' },
  { group: 'Task lists', keys: ['X'], label: 'Complete (or Space)' },
  { group: 'Task lists', keys: ['T'], label: 'Due today' },
  { group: 'Task lists', keys: [['Shift', 'T']], label: 'Due tomorrow' },
  { group: 'Task lists', keys: ['W'], label: 'Due next week' },
  { group: 'Task lists', keys: ['D'], label: 'Pick a due date' },
  { group: 'Task lists', keys: ['M'], label: 'Move to a list' },
  { group: 'Task lists', keys: ['1 2 3'], label: 'Priority high, medium, low' },
  { group: 'Task lists', keys: ['Delete'], label: 'Delete the task (also ⌘/Ctrl+Backspace)' },
  { group: 'Task lists', keys: ['[ ]'], label: 'Upcoming: the day before, the day after' },
  { group: 'Task lists', keys: [[MOD_KEY, 'Z']], label: 'Undo the last task action' },
  { group: 'Pages', keys: ['/'], label: 'Insert a block' },
  { group: 'Pages', keys: ['@ [['], label: 'Link to a page, task or item' },
  { group: 'Pages', keys: ['#'], label: 'Tag the page' },
  { group: 'Pages', keys: [[MOD_KEY, 'B']], label: 'Bold (I italic, U underline, E code)' },
  { group: 'Pages', keys: [[MOD_KEY, 'Shift', 'S']], label: 'Strikethrough' },
  { group: 'Pages', keys: [['Shift', 'Enter']], label: 'Line break inside the block' },
  { group: 'Pages', keys: [[MOD_KEY, 'Enter']], label: 'Check or uncheck the to-do' },
  { group: 'Pages', keys: ['Tab'], label: 'Indent (Shift+Tab outdents)' },
  { group: 'Pages', keys: [['Ctrl', 'Shift', '↑ ↓']], label: 'Move the block up or down' },
  { group: 'Pages', keys: [MAC ? [MOD_KEY, '↑ ↓'] : [MOD_KEY, 'Home End']], label: 'To the start or end of the page' },
  { group: 'Pages', keys: [MAC ? [MOD_KEY, 'Shift', '↑ ↓'] : [MOD_KEY, 'Shift', 'Home End']], label: 'Select to the start or end of the page' },
  { group: 'Pages', keys: [[MOD_KEY, 'A']], label: "Select the block's text, again for every block" },
  { group: 'Pages', keys: ['Esc'], label: 'Select the blocks at the caret' },
  { group: 'Pages', keys: [[MOD_KEY, 'K']], label: 'Link the selected text' },
  { group: 'Pages', keys: [[MOD_KEY, 'J']], label: 'Rewrite with AI (when AI is on)' },
  { group: 'Pages', keys: [[MOD_KEY, 'F']], label: 'Find in the page' },
  { group: 'Pages', keys: [[MOD_KEY, 'Z']], label: 'Undo (with Shift: redo)' },
  { group: 'Focus timer', keys: ['Space'], label: 'Start or pause' },
  { group: 'Focus timer', keys: ['Esc'], label: 'Leave full screen (the timer keeps running)' },
];

export function ShortcutsSheet() {
  return <ShortcutList rows={ROWS} testId="shortcuts-sheet" />;
}

/** The rows by their group, in order. */
function grouped(rows: readonly ShortcutRow[]): Array<{ group: string; rows: ShortcutRow[] }> {
  const out: Array<{ group: string; rows: ShortcutRow[] }> = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (last && (row.group === undefined || row.group === last.group)) last.rows.push(row);
    else out.push({ group: row.group ?? '', rows: [row] });
  }
  return out;
}

export function KeyboardSettings() {
  return (
    <div className="space-y-6" data-testid="shortcuts-sheet">
      {grouped(ROWS).map(({ group, rows }) => (
        <Group key={group} title={group}>
          <div className="px-3.5 py-1">
            <ShortcutList rows={rows} caption={group} testId={`shortcut-list-${group}`} />
          </div>
        </Group>
      ))}
    </div>
  );
}
