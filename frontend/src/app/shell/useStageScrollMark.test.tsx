/**
 * @file useStageScrollMark.test.tsx
 * @description The stage's scroll box carries `data-has-stage-scroll` exactly while a view inside it scrolls on its own (`[data-stage-scroll]`), when the view mounts at first, later (a lazy view), or goes, and when the marker comes or goes on an element that stays.
 * Used by: Vitest.
 */
import { render, waitFor } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { useStageScrollMark } from './useStageScrollMark';

function Box({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useStageScrollMark(box);
  return (
    <div ref={box} data-testid="box">
      {children}
    </div>
  );
}

describe('useStageScrollMark', () => {
  it('is set in the first frame when the view scrolls on its own', () => {
    const { getByTestId } = render(
      <Box>
        <section>
          <div data-stage-scroll="" />
        </section>
      </Box>,
    );
    expect(getByTestId('box')).toHaveAttribute('data-has-stage-scroll');
  });

  it('follows a view that mounts later, goes, and a marker that changes in place', async () => {
    const view = (inner: ReactNode) => <Box>{inner}</Box>;
    const { getByTestId, rerender } = render(view(<p>Loading</p>));
    const box = getByTestId('box');
    expect(box).not.toHaveAttribute('data-has-stage-scroll');
    rerender(view(<div data-stage-scroll="" />));
    await waitFor(() => expect(box).toHaveAttribute('data-has-stage-scroll'));
    rerender(view(<p>Plain</p>));
    await waitFor(() => expect(box).not.toHaveAttribute('data-has-stage-scroll'));
    rerender(view(<div id="same" />));
    box.querySelector('#same')?.setAttribute('data-stage-scroll', '');
    await waitFor(() => expect(box).toHaveAttribute('data-has-stage-scroll'));
    box.querySelector('#same')?.removeAttribute('data-stage-scroll');
    await waitFor(() => expect(box).not.toHaveAttribute('data-has-stage-scroll'));
  });
});
