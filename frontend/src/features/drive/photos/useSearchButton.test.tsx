/**
 * @file useSearchButton.test.tsx
 * @description In Photos the Search buttons open the photo search and the ⌘K shortcut still opens the palette.
 * Used by: Vitest.
 */
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '@/stores/uiStore';
import { useSearchButton } from './useSearchButton';

function Harness({ open, enabled = true }: { open: () => void; enabled?: boolean }) {
  useSearchButton(enabled, open);
  return null;
}

afterEach(() => useUIStore.getState().setPaletteOpen(false));

describe('useSearchButton', () => {
  it('turns a button opening the palette into the photo search', () => {
    const open = vi.fn();
    render(<Harness open={open} />);
    act(() => useUIStore.getState().setPaletteOpen(true));
    expect(open).toHaveBeenCalledTimes(1);
    expect(useUIStore.getState().paletteOpen).toBe(false);
  });

  it('leaves the ⌘K shortcut and a palette opened with words alone', () => {
    const open = vi.fn();
    render(<Harness open={open} />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
      useUIStore.getState().setPaletteOpen(true);
    });
    expect(open).not.toHaveBeenCalled();
    expect(useUIStore.getState().paletteOpen).toBe(true);
    act(() => useUIStore.getState().setPaletteOpen(false));
    act(() => useUIStore.getState().openPalette('invoice'));
    expect(open).not.toHaveBeenCalled();
  });

  it('does nothing where Photos is behind Quick Look', () => {
    const open = vi.fn();
    render(<Harness open={open} enabled={false} />);
    act(() => useUIStore.getState().setPaletteOpen(true));
    expect(open).not.toHaveBeenCalled();
  });
});
