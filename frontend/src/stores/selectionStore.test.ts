/**
 * @file selectionStore.test.ts
 * @description Tests the selection store: single, additive and range selection, select all per container, clearing on a new container, click modifiers.
 * Ported from planneer@a73f6b2:frontend/src/stores/selectionStore.test.ts
 *
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { refKey, selectHasSelection, selectSelectionCount, useSelectionStore, type ItemRef } from './selectionStore';

const page = (id: string): ItemRef => ({ type: 'page', id });
const task = (id: string): ItemRef => ({ type: 'task', id });
const state = () => useSelectionStore.getState();
const ids = () => state().getSelected().map((r) => r.id);
const plain = { shiftKey: false, metaKey: false, ctrlKey: false };

beforeEach(() => {
  state().clearSelection();
  useSelectionStore.setState({ container: null, visibleOrder: [] });
});

describe('selection mode', () => {
  it('is on while something is selected and off when it is cleared', () => {
    state().select(page('a'));
    expect(state().selectionMode).toBe(true);
    state().deselect(page('a'));
    expect(state().selectionMode).toBe(false);
  });

  it('can be switched on by hand, and switching it off clears the selection', () => {
    state().setSelectionMode(true);
    expect(state().selectionMode).toBe(true);
    state().select(page('a'));
    state().setSelectionMode(false);
    expect(state().selectionMode).toBe(false);
    expect(ids()).toEqual([]);
  });
});

describe('select', () => {
  it('replaces the selection by default and adds with additive', () => {
    state().select(page('a'));
    state().select(page('b'));
    expect(ids()).toEqual(['b']);
    state().select(page('c'), { additive: true });
    expect(ids()).toEqual(['b', 'c']);
  });

  it('keeps refs of different types apart even with the same id', () => {
    state().select(page('x'));
    state().select(task('x'), { additive: true });
    expect(state().getSelected()).toEqual([page('x'), task('x')]);
    expect(state().isSelected(task('x'))).toBe(true);
    expect(state().isSelected({ type: 'folder', id: 'x' })).toBe(false);
    expect(refKey(page('x'))).toBe('page:x');
  });

  it('toggles', () => {
    state().toggle(page('a'));
    state().toggle(page('b'));
    state().toggle(page('a'));
    expect(ids()).toEqual(['b']);
  });
});

describe('containers', () => {
  const order = ['a', 'b', 'c', 'd', 'e'].map(page);

  beforeEach(() => state().setVisible('folder1', order));

  it('selects a range in either direction and keeps what was selected', () => {
    state().select(page('a'));
    state().selectRange(page('d'), page('c'));
    expect(ids().sort()).toEqual(['a', 'c', 'd']);
  });

  it('ignores a range with an end that is not visible', () => {
    state().selectRange(page('a'), page('zzz'));
    expect(ids()).toEqual([]);
  });

  it('selects all of the current container', () => {
    state().selectAll();
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(selectSelectionCount(state())).toBe(5);
    expect(selectHasSelection(state())).toBe(true);
  });

  it('selects nothing in an empty container', () => {
    state().setVisible('empty', []);
    state().selectAll();
    expect(state().selectionMode).toBe(false);
  });

  it('keeps the selection when the same container shows new rows, and clears it for another container', () => {
    state().select(page('a'));
    state().setVisible('folder1', [page('a'), page('f')]);
    expect(ids()).toEqual(['a']);
    state().setVisible('folder2', [page('q')]);
    expect(ids()).toEqual([]);
    expect(state().selectionMode).toBe(false);
  });
});

describe('handleItemClick', () => {
  beforeEach(() => state().setVisible('f', ['a', 'b', 'c', 'd'].map(page)));

  it('selects only the clicked item on a plain click', () => {
    state().handleItemClick(page('a'), plain);
    state().handleItemClick(page('b'), { ...plain, metaKey: true });
    expect(ids()).toEqual(['a', 'b']);
  });

  it('toggles with ctrl or meta', () => {
    state().handleItemClick(page('a'), { ...plain, ctrlKey: true });
    state().handleItemClick(page('b'), { ...plain, ctrlKey: true });
    state().handleItemClick(page('a'), { ...plain, ctrlKey: true });
    expect(ids()).toEqual(['b']);
  });

  it('selects a range from the last click with shift', () => {
    state().handleItemClick(page('a'), plain);
    state().handleItemClick(page('c'), { ...plain, shiftKey: true });
    expect(ids()).toEqual(['a', 'b', 'c']);
  });

  it('toggles every click in touch mode', () => {
    state().setSelectionMode(true);
    state().handleItemClick(page('a'), plain);
    state().handleItemClick(page('b'), plain);
    expect(ids()).toEqual(['a', 'b']);
  });

  it('keeps a multiple selection when a selected item is clicked plainly, and narrows it when not', () => {
    state().select(page('a'));
    state().select(page('b'), { additive: true });
    state().handleItemClick(page('a'), plain);
    expect(ids()).toEqual(['a', 'b']);
    state().handleItemClick(page('c'), plain);
    expect(ids()).toEqual(['c']);
  });
});

describe('setSelection', () => {
  beforeEach(() => state().setVisible('f', ['a', 'b', 'c', 'd'].map(page)));

  it('replaces the selection with exactly the given refs', () => {
    state().select(page('a'));
    state().setSelection([page('b'), page('c')]);
    expect(ids()).toEqual(['b', 'c']);
    expect(state().selectionMode).toBe(true);
  });

  it('keeps the anchor a range is measured from, and sets one when there is none', () => {
    state().setSelection([page('c'), page('d')]);
    expect(state().anchor).toEqual(page('c'));
    state().select(page('a'));
    state().setSelection([page('a'), page('b')]);
    expect(state().anchor).toEqual(page('a'));
  });

  it('clears the selection for no refs', () => {
    state().select(page('a'));
    state().setSelection([]);
    expect(ids()).toEqual([]);
    expect(state().selectionMode).toBe(false);
  });
});
