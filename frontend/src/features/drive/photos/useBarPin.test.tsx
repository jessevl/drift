/**
 * @file useBarPin.test.tsx
 * @description Tests that a pinned header sits flush under the phone's pill header as it collapses (its real bottom edge, read on every scroll), and is left to CSS on a wide screen; and that the timeline reads the same pin line, so it names and hides the day headers where the pinned one really is.
 * Used by: Vitest.
 */
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { useBarPin, usePinLine } from './useBarPin';

function Pinned() {
  const ref = useRef<HTMLDivElement>(null);
  useBarPin(ref);
  return (
    <div data-testid="parent" style={{ position: 'relative' }}>
      <div ref={ref} data-testid="pinned" />
    </div>
  );
}

const rect = (top: number, bottom: number): DOMRect => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useBarPin', () => {
  it('follows the pill header bottom on a phone as the large title collapses', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const flush = () => frames.splice(0).forEach((cb) => cb(0));
    const header = document.createElement('div');
    header.dataset.testid = 'phone-header';
    document.body.append(header);
    let bottom = 103;
    vi.spyOn(header, 'getBoundingClientRect').mockImplementation(() => rect(0, bottom));
    const { getByTestId } = render(<Pinned />);
    vi.spyOn(getByTestId('parent'), 'getBoundingClientRect').mockImplementation(() => rect(0, 800));
    act(() => {
      document.dispatchEvent(new Event('scroll'));
      flush();
    });
    expect(getByTestId('pinned').style.top).toBe('103px');
    bottom = 58;
    act(() => {
      document.dispatchEvent(new Event('scroll'));
      flush();
    });
    expect(getByTestId('pinned').style.top).toBe('58px');
  });

  it('leaves a wide screen to the stylesheet', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const { getByTestId } = render(<Pinned />);
    expect(getByTestId('pinned').style.top).toBe('');
  });

  it('gives the timeline the pin line inside its scroller on a phone, and nothing on a wide screen', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const flush = () => frames.splice(0).forEach((cb) => cb(0));
    const header = document.createElement('div');
    header.dataset.testid = 'phone-header';
    document.body.append(header);
    let bottom = 103;
    vi.spyOn(header, 'getBoundingClientRect').mockImplementation(() => rect(0, bottom));
    function Scroller() {
      const ref = useRef<HTMLElement>(null);
      const line = usePinLine(ref);
      return <section ref={ref} data-testid="scroller" data-line={line ?? 'none'} />;
    }
    const { getByTestId } = render(<Scroller />);
    vi.spyOn(getByTestId('scroller'), 'getBoundingClientRect').mockImplementation(() => rect(10, 800));
    act(() => {
      document.dispatchEvent(new Event('scroll'));
      flush();
    });
    expect(getByTestId('scroller').dataset.line).toBe('93');
    bottom = 58;
    act(() => {
      document.dispatchEvent(new Event('scroll'));
      flush();
    });
    expect(getByTestId('scroller').dataset.line).toBe('48');
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    act(() => {
      document.dispatchEvent(new Event('scroll'));
      flush();
    });
    expect(getByTestId('scroller').dataset.line).toBe('none');
  });
});
