/**
 * @file taskKeys.ts
 * @description The keys of the task views as data, so the handler and the menu hints agree: which key does what, and what to call it.
 * Used by: useTaskKeys, the task menu.
 */

export type TaskKeyAction = 'down' | 'up' | 'open' | 'complete' | 'delete' | 'today' | 'tomorrow' | 'nextWeek' | 'pickDate' | 'move' | 'high' | 'medium' | 'low' | 'tag' | 'assign';

/** The action of a key press, or null. Shift matters for T (tomorrow) and turns the movers (arrows, J, K) into range selectors; Cmd/Ctrl turns Backspace into a delete and every other key into nothing. */
export function taskKeyAction(key: string, shift: boolean, mod = false): TaskKeyAction | null {
  if (mod) return key === 'Backspace' ? 'delete' : null;
  switch (key) {
    case 'ArrowDown':
    case 'j':
      return 'down';
    case 'J':
      return shift ? 'down' : null;
    case 'ArrowUp':
    case 'k':
      return 'up';
    case 'K':
      return shift ? 'up' : null;
    case 'Enter':
    case 'e':
      return 'open';
    case ' ':
    case 'x':
      return 'complete';
    // Backspace alone never deletes; Cmd/Ctrl+Backspace does, see `taskKeyAction`'s caller.
    case 'Delete':
      return 'delete';
    case 't':
      return 'today';
    case 'T':
      return shift ? 'tomorrow' : null;
    case 'w':
      return 'nextWeek';
    case 'd':
      return 'pickDate';
    case 'm':
      return 'move';
    case '1':
      return 'high';
    case '2':
      return 'medium';
    case '3':
      return 'low';
    case '#':
      return 'tag';
    case '@':
      return 'assign';
    default:
      return null;
  }
}

/** The hints the task menu shows beside its entries. */
export const TASK_KEY_HINTS = { complete: 'X', today: 'T', tomorrow: '⇧T', nextWeek: 'W', pickDate: 'D', move: 'M', high: '1', medium: '2', low: '3', tag: '#', assign: '@', delete: 'Del' } as const;
