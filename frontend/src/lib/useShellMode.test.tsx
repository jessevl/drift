/**
 * @file useShellMode.test.tsx
 * @description Tests the width breakpoints of the shell: phone below 768 px, compact from 768 to 1100 px, two cards above, with no input-device check, and a live switch when the window is resized.
 * Used by: Vitest.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useIsCompact, useIsMobile } from '@frameer/shell/useShellMode';

type Listener = () => void;

/** A window of the given width: matchMedia answers min-width and max-width queries and notifies on resize. */
function fakeWindow(initial: number) {
  let width = initial;
  const listeners = new Set<Listener>();
  const matches = (query: string): boolean => {
    const min = /min-width:\s*(\d+)px/.exec(query)?.[1];
    const max = /max-width:\s*(\d+)px/.exec(query)?.[1];
    return (min === undefined || width >= Number(min)) && (max === undefined || width <= Number(max));
  };
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      get matches() {
        return matches(query);
      },
      media: query,
      addEventListener: (_: string, listener: Listener) => listeners.add(listener),
      removeEventListener: (_: string, listener: Listener) => listeners.delete(listener),
    }),
  });
  return {
    resize(next: number) {
      width = next;
      for (const listener of listeners) listener();
    },
  };
}

function shellAt(width: number): { mobile: boolean; compact: boolean } {
  fakeWindow(width);
  const mobile = renderHook(() => useIsMobile()).result.current;
  const compact = renderHook(() => useIsCompact()).result.current;
  return { mobile, compact };
}

describe('useShellMode', () => {
  afterEach(() => Reflect.deleteProperty(window, 'matchMedia'));

  it.each([
    [390, { mobile: true, compact: false }],
    [767, { mobile: true, compact: false }],
    [768, { mobile: false, compact: true }],
    [900, { mobile: false, compact: true }],
    [1100, { mobile: false, compact: true }],
    [1101, { mobile: false, compact: false }],
    [1440, { mobile: false, compact: false }],
  ])('at %i px', (width, expected) => {
    expect(shellAt(width)).toEqual(expected);
  });

  it('switches shells when the window is resized across a breakpoint', () => {
    const win = fakeWindow(1280);
    const { result } = renderHook(() => ({ mobile: useIsMobile(), compact: useIsCompact() }));
    expect(result.current).toEqual({ mobile: false, compact: false });
    act(() => win.resize(900));
    expect(result.current).toEqual({ mobile: false, compact: true });
    act(() => win.resize(390));
    expect(result.current).toEqual({ mobile: true, compact: false });
  });
});
