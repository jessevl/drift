/**
 * @file useClosedSidePanel.test.tsx
 * @description A board closes a side panel carried over from another view, keeps what the user opens on it, and restores the old state on leaving untouched.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useNavigationStore } from '@/stores/navigationStore';
import { useClosedSidePanel } from './useClosedSidePanel';

describe('useClosedSidePanel', () => {
  beforeEach(() => useNavigationStore.setState({ sidePanelOpen: false }));

  it('closes a carried-over panel and restores it on leaving untouched', () => {
    useNavigationStore.setState({ sidePanelOpen: true });
    const { unmount } = renderHook(() => useClosedSidePanel('b1'));
    expect(useNavigationStore.getState().sidePanelOpen).toBe(false);
    unmount();
    expect(useNavigationStore.getState().sidePanelOpen).toBe(true);
  });

  it('keeps a panel the user opened on the board', () => {
    useNavigationStore.setState({ sidePanelOpen: true });
    const { unmount } = renderHook(() => useClosedSidePanel('b1'));
    useNavigationStore.getState().setSidePanelOpen(true);
    unmount();
    expect(useNavigationStore.getState().sidePanelOpen).toBe(true);
  });

  it('leaves a closed panel closed', () => {
    const { unmount } = renderHook(() => useClosedSidePanel('b1'));
    unmount();
    expect(useNavigationStore.getState().sidePanelOpen).toBe(false);
  });
});
