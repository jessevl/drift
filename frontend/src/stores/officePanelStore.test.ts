/**
 * @file officePanelStore.test.ts
 * @description Tests the side panel pages a document editor adds: opening shows Info first, show switches the page, a target is kept per page and an unchanged one leaves the state alone, and closing drops tabs and targets.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useOfficePanelStore } from './officePanelStore';

describe('officePanelStore', () => {
  beforeEach(() => useOfficePanelStore.getState().close());

  it('opens on Info, switches pages and closes', () => {
    const store = useOfficePanelStore;
    store.getState().open([{ id: 'outline', label: 'Outline' }]);
    expect(store.getState()).toMatchObject({ active: 'info', tabs: [{ id: 'outline', label: 'Outline' }] });
    store.getState().show('outline');
    expect(store.getState().active).toBe('outline');
    store.getState().close();
    expect(store.getState()).toMatchObject({ active: 'info', tabs: [], targets: {} });
  });

  it('keeps one target per page and ignores an unchanged one', () => {
    const element = document.createElement('div');
    useOfficePanelStore.getState().setTarget('outline', element);
    const before = useOfficePanelStore.getState();
    useOfficePanelStore.getState().setTarget('outline', element);
    expect(useOfficePanelStore.getState()).toBe(before);
    expect(before.targets.outline).toBe(element);
  });
});
