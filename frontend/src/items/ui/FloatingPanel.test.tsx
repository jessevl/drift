/**
 * @file FloatingPanel.test.tsx
 * @description The phone sheet of FloatingPanel: dragging its top down far enough closes it, a short drag springs back, and `bottomInset` lifts it above the keyboard. The panel focuses its `data-autofocus` control and grows without a fade.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FloatingPanel } from './FloatingPanel';

function sheet(onClose = vi.fn(), bottomInset = 0) {
  render(
    <FloatingPanel sheet anchor={{ x: 0, y: 0 }} onClose={onClose} label="Test" header={<p>Head</p>} bottomInset={bottomInset}>
      <p>Body</p>
    </FloatingPanel>,
  );
  return onClose;
}

const drag = (from: number, to: number) => {
  const grip = screen.getByTestId('sheet-grip');
  fireEvent.touchStart(grip, { touches: [{ clientY: from }] });
  fireEvent.touchMove(grip, { touches: [{ clientY: to }] });
  fireEvent.touchEnd(grip);
};

describe('FloatingPanel sheet', () => {
  it('closes when its top is dragged down far enough', () => {
    const onClose = sheet();
    drag(100, 260);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('springs back after a short drag', () => {
    const onClose = sheet();
    drag(100, 140);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('menu-sheet').style.transform).toBe('');
  });

  it('rides above the keyboard', () => {
    sheet(vi.fn(), 300);
    expect(screen.getByTestId('menu-sheet').style.bottom).toContain('300px');
  });
});

describe('FloatingPanel focus and motion', () => {
  it('opens with the focus on the control marked data-autofocus, not the first one', () => {
    render(
      <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={vi.fn()} label="Add">
        <button type="button">Inside this page</button>
        <button type="button" data-autofocus="">
          New page
        </button>
      </FloatingPanel>,
    );
    expect(screen.getByRole('button', { name: 'New page' })).toHaveFocus();
  });

  it('grows without fading, on its solid surface from the first frame', () => {
    render(
      <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={vi.fn()} label="Menu">
        <button type="button">One</button>
      </FloatingPanel>,
    );
    const panel = screen.getByRole('dialog', { name: 'Menu' });
    expect(panel).toHaveClass('motion-pop-solid');
    expect(panel).not.toHaveClass('motion-pop');
  });
});
