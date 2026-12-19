/**
 * @file paneWiring.test.tsx
 * @description Tests Drift's pane over Frameer's parts: `usePaneFromStore` on the UI store drives Frameer's FloatingPane. It is absent while closed, shows when opened, closes on Escape and on a link click, and a hover-opened pane closes when the pointer leaves while a pinned one stays.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '@/stores/uiStore';

vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => false, useIsCompact: () => true }));

const { FloatingPane } = await import('@frameer/shell/FloatingPane');
const { HOVER_CLOSE_MS, usePaneFromStore } = await import('@frameer/shell/usePane');

function Wired() {
  const pane = usePaneFromStore(useUIStore, {
    collapsed: 'paneCollapsed',
    open: 'compactPaneOpen',
    setOpen: 'setCompactPaneOpen',
    toggleCollapsed: 'togglePane',
    toggleOpen: 'toggleCompactPane',
    openOnHover: 'openPaneOnHover',
    closeOnLeave: 'closePaneOnLeave',
  });
  return (
    <FloatingPane pane={pane}>
      <a href="/pages">Pages</a>
    </FloatingPane>
  );
}

describe('the pane wired to the UI store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useUIStore.setState({ compactPaneOpen: false, compactPaneHover: false });
  });

  it('renders nothing while closed and the pane once opened', () => {
    render(<Wired />);
    expect(screen.queryByTestId('compact-pane')).toBeNull();
    act(() => useUIStore.getState().toggleCompactPane());
    expect(screen.getByTestId('compact-pane')).toBeInTheDocument();
  });

  it('closes on Escape and when a link in it is followed', () => {
    render(<Wired />);
    act(() => useUIStore.getState().toggleCompactPane());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUIStore.getState().compactPaneOpen).toBe(false);
    act(() => useUIStore.getState().toggleCompactPane());
    fireEvent.click(screen.getByText('Pages'));
    expect(useUIStore.getState().compactPaneOpen).toBe(false);
  });

  it('closes after the pointer leaves when hovering opened it, but not when it was pinned', () => {
    render(<Wired />);
    act(() => useUIStore.getState().openPaneOnHover());
    fireEvent.pointerEnter(screen.getByTestId('compact-pane'));
    fireEvent.pointerLeave(screen.getByTestId('compact-pane'));
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS + 10));
    expect(useUIStore.getState().compactPaneOpen).toBe(false);

    act(() => useUIStore.getState().toggleCompactPane());
    fireEvent.pointerLeave(screen.getByTestId('compact-pane'));
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS + 10));
    expect(useUIStore.getState().compactPaneOpen).toBe(true);
  });
});
