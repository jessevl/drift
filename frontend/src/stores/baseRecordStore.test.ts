/**
 * @file baseRecordStore.test.ts
 * @description The base record store's panel states: a field or settings open over the record or About and close back to it, a field and settings replace each other, a record replaces either, publishing again keeps what is open while another base forgets it, and leaving the base clears everything.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useBaseRecordStore } from './baseRecordStore';

const state = () => useBaseRecordStore.getState();

describe('baseRecordStore', () => {
  beforeEach(() => {
    state().release(state().baseId ?? '');
    state().publish('b1', []);
  });

  it('opens a field over About and closes back to About', () => {
    state().openField({ kind: 'field', id: 'f1' });
    expect(state().field).toEqual({ kind: 'field', id: 'f1' });
    expect(state().openRowId).toBeNull();
    state().closeField();
    expect(state().field).toBeNull();
    expect(state().openRowId).toBeNull();
  });

  it('opens a field over a record and returns to the record', () => {
    state().open('r1');
    state().openField({ kind: 'field', id: 'f1' });
    expect(state().openRowId).toBe('r1');
    state().closeField();
    expect(state().openRowId).toBe('r1');
  });

  it('replaces an open field with a record, and one field with another or a new one', () => {
    state().openField({ kind: 'field', id: 'f1' });
    state().openField({ kind: 'new', place: { next: 'f1', side: 'right' } });
    expect(state().field).toEqual({ kind: 'new', place: { next: 'f1', side: 'right' } });
    state().open('r2');
    expect(state().field).toBeNull();
    expect(state().openRowId).toBe('r2');
  });

  it('keeps what is open while the same base publishes rows, forgets it for another base or on release', () => {
    state().open('r1');
    state().openField({ kind: 'field', id: 'f1' });
    state().publish('b1', []);
    expect(state().field).not.toBeNull();
    expect(state().openRowId).toBe('r1');
    state().publish('b2', []);
    expect(state().field).toBeNull();
    expect(state().openRowId).toBeNull();
    state().openField({ kind: 'field', id: 'f9' });
    state().release('other');
    expect(state().field).not.toBeNull();
    state().release('b2');
    expect(state()).toMatchObject({ baseId: null, field: null, openRowId: null, rows: [] });
  });

  it('opens settings over About or a record and closes back to it', () => {
    state().openSettings({ kind: 'view', viewId: 'v1', section: 'colors' });
    expect(state().settings).toEqual({ kind: 'view', viewId: 'v1', section: 'colors' });
    state().closeSettings();
    expect(state().settings).toBeNull();
    expect(state().openRowId).toBeNull();
    state().open('r1');
    state().openSettings({ kind: 'block', viewId: 'v2', blockId: 'k1' });
    expect(state().openRowId).toBe('r1');
    state().closeSettings();
    expect(state().openRowId).toBe('r1');
  });

  it('lets a field and settings replace each other, and a record replace either', () => {
    state().open('r1');
    state().openField({ kind: 'field', id: 'f1' });
    state().openSettings({ kind: 'view', viewId: 'v1' });
    expect(state().field).toBeNull();
    expect(state().settings).toEqual({ kind: 'view', viewId: 'v1' });
    state().openField({ kind: 'new' });
    expect(state().settings).toBeNull();
    expect(state().field).toEqual({ kind: 'new' });
    state().openSettings({ kind: 'view', viewId: 'v1' });
    state().open('r2');
    expect(state()).toMatchObject({ openRowId: 'r2', field: null, settings: null });
    // Closing what is not open changes nothing; About (null) also replaces settings.
    state().closeField();
    expect(state().openRowId).toBe('r2');
    state().openSettings({ kind: 'view', viewId: 'v1' });
    state().open(null);
    expect(state()).toMatchObject({ openRowId: null, settings: null });
  });

  it('forgets open settings for another base and on release', () => {
    state().openSettings({ kind: 'view', viewId: 'v1' });
    state().publish('b1', []);
    expect(state().settings).not.toBeNull();
    state().publish('b2', []);
    expect(state().settings).toBeNull();
    state().openSettings({ kind: 'view', viewId: 'v1' });
    state().release('b2');
    expect(state().settings).toBeNull();
  });
});
