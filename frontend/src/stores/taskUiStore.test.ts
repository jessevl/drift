/**
 * @file taskUiStore.test.ts
 * @description Tests that selecting a task opens the side panel, or the edit dialog once the user closed the panel on purpose.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useNavigationStore } from './navigationStore';
import { openTaskInPanel, useTaskUiStore } from './taskUiStore';

describe('openTaskInPanel', () => {
  beforeEach(() => {
    useNavigationStore.setState({ sidePanelOpen: false, sidePanelDismissed: false });
    useTaskUiStore.setState({ selectedTaskId: null, editModalId: null });
  });

  it('opens the side panel when it was never closed on purpose', () => {
    openTaskInPanel('t1');
    expect(useNavigationStore.getState()).toMatchObject({ sidePanelOpen: true });
    expect(useTaskUiStore.getState()).toMatchObject({ selectedTaskId: 't1', editModalId: null });
  });

  it('opens the edit dialog instead once the user closed the panel', () => {
    useNavigationStore.getState().setSidePanelOpen(true);
    useNavigationStore.getState().toggleSidePanel();
    openTaskInPanel('t2');
    expect(useNavigationStore.getState().sidePanelOpen).toBe(false);
    expect(useTaskUiStore.getState()).toMatchObject({ selectedTaskId: 't2', editModalId: 't2' });
  });

  it('keeps using the panel while it is open', () => {
    useNavigationStore.getState().setSidePanelOpen(true);
    openTaskInPanel('t3');
    expect(useTaskUiStore.getState().editModalId).toBeNull();
  });
});
