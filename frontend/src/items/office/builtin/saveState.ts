/**
 * @file saveState.ts
 * @description The save state of the built-in office editor as a pure reducer: saved, changed since the last save, saving, failed, or changed elsewhere (a conflict). A change made while a save is in flight keeps the document dirty once the save lands, because the saved bytes may predate it.
 *
 * Changes and saves carry the editor's document version where the editor reports one. The editors report the last keystroke's
 * change a moment late, often after Ctrl+S has taken the bytes that already hold it: a change whose version is the saved one
 * is that late report, not a new edit, and leaves the document saved.
 *
 * Used by: useOfficeSave.
 */

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface SaveState {
  status: SaveStatus;
  /** A change arrived while the save was running. */
  changedWhileSaving: boolean;
  /** The version of the last change that arrived while the save was running, when the editor reported one. */
  changedVersion: string | null;
  /** The document version the last successful save wrote, when known. */
  savedVersion: string | null;
  message: string;
}

export type SaveEvent =
  | { type: 'change'; version?: string | null }
  | { type: 'start' }
  | { type: 'done'; version?: string | null }
  | { type: 'fail'; message: string }
  | { type: 'conflict' };

export const INITIAL_SAVE_STATE: SaveState = { status: 'saved', changedWhileSaving: false, changedVersion: null, savedVersion: null, message: '' };

export function saveReducer(state: SaveState, event: SaveEvent): SaveState {
  const settled = { changedWhileSaving: false, changedVersion: null, message: '' };
  switch (event.type) {
    case 'change': {
      const version = event.version ?? null;
      // The late report of an edit the last save already wrote.
      if (version !== null && version === state.savedVersion && state.status !== 'saving') return state;
      if (state.status === 'saving') return { ...state, changedWhileSaving: true, changedVersion: version };
      return { ...state, ...settled, status: 'dirty' };
    }
    case 'start':
      return { ...state, ...settled, status: 'saving' };
    case 'done': {
      const version = event.version ?? null;
      const reportedLate = version !== null && state.changedVersion === version;
      const status = state.changedWhileSaving && !reportedLate ? 'dirty' : 'saved';
      return { ...settled, status, savedVersion: version };
    }
    case 'fail':
      return { ...state, ...settled, status: 'error', message: event.message };
    case 'conflict':
      return { ...state, ...settled, status: 'conflict' };
  }
}
