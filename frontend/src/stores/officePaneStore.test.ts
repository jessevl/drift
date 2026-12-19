/**
 * @file officePaneStore.test.ts
 * @description Tests the section pane a document editor takes over: claiming sets the heading, the target is kept and an unchanged one leaves the state alone, and releasing drops the claim (the shell's element clears the target).
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { useOfficePaneStore } from './officePaneStore';

describe('officePaneStore', () => {
  it('claims, keeps the target and releases', () => {
    const run = () => undefined;
    const store = useOfficePaneStore;
    store.getState().claim({ title: 'Slides', add: { label: 'New slide', run } });
    const element = document.createElement('div');
    store.getState().setTarget(element);
    const before = store.getState();
    store.getState().setTarget(element);
    expect(store.getState()).toBe(before);
    expect(before).toMatchObject({ pane: { title: 'Slides', add: { label: 'New slide' } }, target: element });
    store.getState().release();
    expect(store.getState().pane).toBeNull();
    store.getState().setTarget(null);
    expect(store.getState().target).toBeNull();
  });
});
