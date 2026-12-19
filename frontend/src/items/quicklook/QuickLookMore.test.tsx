/**
 * @file QuickLookMore.test.tsx
 * @description Quick Look's More menu: a popover under its button on a desktop, a bottom sheet only on a phone; Share is not in it (the bar has it) and a phone leaves out "Open in new tab".
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

let phone = false;
vi.mock('@frameer/components/ui/FloatingSurface', () => ({ usePhoneWidth: () => phone }));
const { QuickLookMore } = await import('./QuickLookMore');

const actions = { download: vi.fn(), addToAlbum: vi.fn() };

describe('QuickLookMore', () => {
  it('opens a popover anchored to its button on a desktop, not a full-width sheet', () => {
    phone = false;
    render(<QuickLookMore actions={{ ...actions, newTabHref: '/x' }} className="" />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('menu', { name: 'More' })).toBeInTheDocument();
    expect(screen.queryByTestId('menu-sheet')).toBeNull();
    expect(screen.getByRole('menuitem', { name: /Open in new tab/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /^Share/ })).toBeNull();
  });

  it('is a sheet on a phone', () => {
    phone = true;
    render(<QuickLookMore actions={{ ...actions, remove: vi.fn() }} className="" />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByTestId('menu-sheet')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Move to trash/ })).toBeInTheDocument();
  });
});
