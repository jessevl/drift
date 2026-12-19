/**
 * @file openPill.test.tsx
 * @description The "Open" pill of the selected row, the text a conversion kept for a cell that did not fit, and the frozen column's edge.
 * Used by: Vitest.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { keptText } from '../shownValue';
import { CellView } from './Cell';
import { FROZEN_EDGE, useScrolledX } from './frozenEdge';
import { OpenPill } from './OpenPill';

const field = (type: FieldDef['type']): FieldDef => ({ id: 'f', name: 'Qty', type, config: {} });
const row = (data: BaseRow['data']): BaseRow => ({ id: 'r', data }) as BaseRow;

describe('OpenPill', () => {
  it('opens the record without starting a selection', () => {
    const onOpen = vi.fn();
    const onMouseDown = vi.fn();
    render(
      <div onMouseDown={onMouseDown}>
        <OpenPill onOpen={onOpen} />
      </div>,
    );
    const pill = screen.getByRole('button', { name: 'Open record' });
    expect(pill.textContent).toBe('');
    fireEvent.mouseDown(pill);
    fireEvent.click(pill);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onMouseDown).not.toHaveBeenCalled();
  });
});

describe('keptText', () => {
  it('returns the text kept for an empty cell, and nothing once the cell has a value', () => {
    expect(keptText(row({ '~f': 'n/a' }), field('number'))).toBe('n/a');
    expect(keptText(row({ f: 5, '~f': 'n/a' }), field('number'))).toBeUndefined();
    expect(keptText(row({}), field('number'))).toBeUndefined();
    expect(keptText(row({ '~f': 7 }), field('number'))).toBeUndefined();
  });

  it('is shown muted by the cell, with the reason on hover', () => {
    render(<CellView field={field('number')} value={undefined} kept="n/a" />);
    const kept = screen.getByTestId('kept-text');
    expect(kept).toHaveTextContent('n/a');
    expect(kept.getAttribute('title')).toContain('kept as text');
  });
});

describe('the frozen column edge', () => {
  it('uses a Frameer shadow token, clipped to the column edge', () => {
    expect(FROZEN_EDGE).toContain('var(--shadow-');
  });

  it('shows only while the grid is scrolled sideways', () => {
    const { result } = renderHook(() => useScrolledX());
    expect(result.current.scrolledX).toBe(false);
    act(() => result.current.onScroll({ currentTarget: { scrollLeft: 40 } } as never));
    expect(result.current.scrolledX).toBe(true);
    act(() => result.current.onScroll({ currentTarget: { scrollLeft: 0 } } as never));
    expect(result.current.scrolledX).toBe(false);
  });
});
