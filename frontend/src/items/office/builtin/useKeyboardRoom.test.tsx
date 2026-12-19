/**
 * @file useKeyboardRoom.test.tsx
 * @description Tests the on-screen keyboard measure with a stand-in visual viewport: nothing while the viewport is the window's height or only the address bar is gone, the covered part of the element once a keyboard shrinks it.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardRoom } from './useKeyboardRoom';

class FakeViewport extends EventTarget {
  height = 844;
  offsetTop = 0;
}

let viewport: FakeViewport;

function Probe() {
  const ref = useRef<HTMLDivElement>(null);
  const room = useKeyboardRoom(ref);
  return (
    <div ref={ref} data-testid="probe">
      {room}
    </div>
  );
}

beforeEach(() => {
  viewport = new FakeViewport();
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    queueMicrotask(() => run(0));
    return 1;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 0, y: 100, width: 390, height: 640 }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const resize = (height: number) =>
  act(async () => {
    viewport.height = height;
    viewport.dispatchEvent(new Event('resize'));
    await Promise.resolve();
  });

describe('useKeyboardRoom', () => {
  it('is 0 without a keyboard, and when only the address bar went', async () => {
    render(<Probe />);
    expect(screen.getByTestId('probe').textContent).toBe('0');
    await resize(780);
    expect(screen.getByTestId('probe').textContent).toBe('0');
  });

  it('is the part of the element under the keyboard', async () => {
    render(<Probe />);
    // The element runs to 740; the keyboard leaves 508 px visible.
    await resize(508);
    expect(screen.getByTestId('probe').textContent).toBe('232');
    await resize(844);
    expect(screen.getByTestId('probe').textContent).toBe('0');
  });
});
