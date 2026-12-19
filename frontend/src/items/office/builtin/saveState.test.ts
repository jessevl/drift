/**
 * @file saveState.test.ts
 * @description The save-state reducer and the extension to editor choice of the built-in office editor.
 */
import { describe, expect, it } from 'vitest';
import { builtinKindOfExtension } from './builtinKind';
import { INITIAL_SAVE_STATE, saveReducer, type SaveEvent, type SaveState } from './saveState';

const run = (events: SaveEvent[]): SaveState => events.reduce(saveReducer, INITIAL_SAVE_STATE);

describe('builtinKindOfExtension', () => {
  it('picks the editor by extension and refuses everything else', () => {
    expect(builtinKindOfExtension('docx')).toBe('docx');
    expect(builtinKindOfExtension('xlsx')).toBe('xlsx');
    expect(builtinKindOfExtension('pptx')).toBe('pptx');
    for (const other of ['odt', 'doc', 'xls', 'ppt', 'pdf', '']) expect(builtinKindOfExtension(other)).toBeNull();
  });
});

describe('saveReducer', () => {
  it('walks saved, dirty, saving, saved', () => {
    expect(INITIAL_SAVE_STATE.status).toBe('saved');
    expect(run([{ type: 'change' }]).status).toBe('dirty');
    expect(run([{ type: 'change' }, { type: 'start' }]).status).toBe('saving');
    expect(run([{ type: 'change' }, { type: 'start' }, { type: 'done' }]).status).toBe('saved');
  });
  it('stays dirty when the document changed during the save', () => {
    const state = run([{ type: 'change' }, { type: 'start' }, { type: 'change' }, { type: 'done' }]);
    expect(state.status).toBe('dirty');
  });
  it('takes a late change report of the saved version for what it is', () => {
    // Ctrl+S right after typing: the keystroke's change arrives during the save, or after it, with the saved version.
    expect(run([{ type: 'change', version: 'v1' }, { type: 'start' }, { type: 'change', version: 'v2' }, { type: 'done', version: 'v2' }]).status).toBe('saved');
    expect(run([{ type: 'change', version: 'v1' }, { type: 'start' }, { type: 'done', version: 'v2' }, { type: 'change', version: 'v2' }]).status).toBe('saved');
  });
  it('stays dirty for a change newer than the saved version', () => {
    expect(run([{ type: 'start' }, { type: 'change', version: 'v2' }, { type: 'change', version: 'v3' }, { type: 'done', version: 'v2' }]).status).toBe('dirty');
    expect(run([{ type: 'start' }, { type: 'done', version: 'v2' }, { type: 'change', version: 'v3' }]).status).toBe('dirty');
    // Without versions every change during a save counts.
    expect(run([{ type: 'start' }, { type: 'change' }, { type: 'done' }]).status).toBe('dirty');
  });
  it('keeps the error with its message', () => {
    const state = run([{ type: 'change' }, { type: 'start' }, { type: 'fail', message: 'offline' }]);
    expect(state).toMatchObject({ status: 'error', message: 'offline' });
    expect(run([{ type: 'change' }, { type: 'start' }, { type: 'conflict' }]).status).toBe('conflict');
  });
});
