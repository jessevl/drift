/**
 * @file ShortcutsOverlay.test.tsx
 * @description Tests the `?` key and the shortcuts overlay it opens: a dialog on the desktop and a bottom sheet on a phone over the current view (the address does not change), with the settings page's list and a link to that page; Escape closes it and the focus returns where it was; `?` typed in a field or with a dialog open stays out of it.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ on: false }));
vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => phone.on }));
vi.mock('@frameer/hooks/useMobileDetection', () => ({ useIsTouch: () => false, useIsMobile: () => phone.on, usePrefersReducedMotion: () => true }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  Link: ({ to, params, children, onClick }: { to: string; params?: { section: string }; children: ReactNode; onClick?: () => void }) => (
    <a
      href={to.replace('$section', params?.section ?? '')}
      onClick={(event) => {
        event.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  ),
}));

const { useShortcutsKey } = await import('./useShortcutsKey');
const { ShortcutsOverlay } = await import('./ShortcutsOverlay');
const { useUIStore } = await import('@/stores/uiStore');

function Host() {
  useShortcutsKey();
  const open = useUIStore((s) => s.shortcutsOpen);
  return (
    <>
      <input aria-label="field" />
      <button type="button">Groceries</button>
      {open ? <ShortcutsOverlay /> : null}
    </>
  );
}

beforeEach(() => {
  phone.on = false;
  navigate.mockReset();
  useUIStore.setState({ shortcutsOpen: false });
});

describe('the ? key', () => {
  it('opens the shortcuts over the view as a dialog, without going anywhere', () => {
    render(<Host />);
    screen.getByRole('button', { name: 'Groceries' }).focus();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Groceries' }), { key: '?' });
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('menu-sheet')).toBeNull();
    expect(screen.getByTestId('shortcuts-sheet')).toHaveTextContent('Open search and commands');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole('link', { name: /All shortcuts in Settings/ })).toHaveAttribute('href', '/settings/shortcuts');
  });

  it('closes on Escape and gives the focus back', () => {
    render(<Host />);
    const row = screen.getByRole('button', { name: 'Groceries' });
    row.focus();
    fireEvent.keyDown(row, { key: '?' });
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    act(() => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
    expect(useUIStore.getState().shortcutsOpen).toBe(false);
    expect(document.activeElement).toBe(row);
  });

  it('is a bottom sheet on a phone', () => {
    phone.on = true;
    render(<Host />);
    fireEvent.keyDown(document.body, { key: '?' });
    const sheet = screen.getByTestId('menu-sheet');
    expect(sheet).toHaveAttribute('aria-label', 'Keyboard shortcuts');
    expect(sheet).toHaveTextContent('Open search and commands');
    expect(screen.getByRole('link', { name: /All shortcuts in Settings/ })).toHaveAttribute('href', '/settings/shortcuts');
  });

  it('closes when the link to Settings is followed', () => {
    render(<Host />);
    fireEvent.keyDown(document.body, { key: '?' });
    fireEvent.click(screen.getByRole('link', { name: /All shortcuts in Settings/ }));
    expect(useUIStore.getState().shortcutsOpen).toBe(false);
  });

  it('leaves ? alone in a text field and while a dialog is open', () => {
    const { rerender } = render(<Host />);
    const field = screen.getByLabelText('field');
    const typed = fireEvent.keyDown(field, { key: '?' });
    expect(typed).toBe(true);
    expect(useUIStore.getState().shortcutsOpen).toBe(false);
    rerender(
      <>
        <div role="dialog" aria-modal="true" hidden />
        <Host />
      </>,
    );
    fireEvent.keyDown(document.body, { key: '?' });
    expect(useUIStore.getState().shortcutsOpen).toBe(false);
  });
});
