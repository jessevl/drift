/**
 * @file Filmstrip.test.tsx
 * @description Tests Quick Look's filmstrip: the current cell is marked, a page shows its opening lines instead of a glyph, the count carries the viewer's detail, a click picks a cell, and the one coral bar is placed under the current cell and moves when the current one changes.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
const thumbs: Record<string, string> = {};
vi.mock('@/items/children/useThumbUrl', () => ({ useThumbUrl: (item: { id: string }) => thumbs[item.id] ?? null }));

import { Filmstrip } from './Filmstrip';

const items = [makeItem({ id: 'a', type: 'page', name: 'A.dpage', excerpt: 'Opening lines of A' }), makeItem({ id: 'b', type: 'folder', name: 'B' }), makeItem({ id: 'c', type: 'folder', name: 'C' })];

describe('Filmstrip', () => {
  it('marks the current cell, shows a page’s excerpt and counts', () => {
    render(<Filmstrip items={items} index={1} onPick={vi.fn()} detail="Page 2 of 9" />);
    const cells = screen.getAllByTestId('filmstrip-cell');
    expect(cells).toHaveLength(3);
    expect(cells[1]).toHaveAttribute('aria-current', 'true');
    expect(cells[0]).toHaveTextContent('Opening lines of A');
    expect(screen.getByTestId('filmstrip-count')).toHaveTextContent('2 of 3 · Page 2 of 9');
  });

  it('names a page\'s cell without its native extension and a file\'s with its own', () => {
    render(<Filmstrip items={[...items, makeItem({ id: 'pdf', type: 'file', name: 'Policy.pdf', mime: 'application/pdf' })]} index={0} onPick={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'A' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Policy.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /\.dpage/ })).toBeNull();
  });

  it('does not claim a total for a window of a longer list', () => {
    render(<Filmstrip items={items} index={1} onPick={vi.fn()} partial />);
    expect(screen.queryByTestId('filmstrip-count')).toBeNull();
  });

  it('picks the clicked cell', () => {
    const onPick = vi.fn();
    render(<Filmstrip items={items} index={0} onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'C' }));
    expect(onPick).toHaveBeenCalledWith(2);
  });

  it('keeps one bar that is placed again when the current cell changes', () => {
    const { rerender } = render(<Filmstrip items={items} index={0} onPick={vi.fn()} />);
    expect(screen.getAllByTestId('filmstrip-bar')).toHaveLength(1);
    rerender(<Filmstrip items={items} index={2} onPick={vi.fn()} />);
    expect(screen.getAllByTestId('filmstrip-bar')).toHaveLength(1);
    expect(screen.getByTestId('filmstrip-bar').style.transform).toMatch(/^translateX\(/);
  });

  it('is a compact pill whose ends are padded and faded, so no thumbnail is cut at the round ends', () => {
    render(<Filmstrip items={items} index={0} onPick={vi.fn()} />);
    expect(screen.getByTestId('filmstrip').className).toContain('max-w-[min(100%,34rem)]');
    expect(screen.getAllByTestId('filmstrip-cell')[0]?.parentElement?.parentElement?.className).toContain('px-2.5');
  });

  it('puts the type glyph on a document’s first page, and falls back to the glyph when the thumbnail fails', () => {
    const pdf = makeItem({ id: 'pdf', type: 'file', name: 'Policy.pdf', mime: 'application/pdf' });
    thumbs.pdf = '/api/blobs/aa?v=s&t=x';
    render(<Filmstrip items={[pdf]} index={0} onPick={vi.fn()} />);
    expect(screen.getByTestId('filmstrip-kind')).toBeInTheDocument();
    fireEvent.error(document.querySelector('img') as HTMLImageElement);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.queryByTestId('filmstrip-kind')).toBeNull();
    expect(screen.getByTestId('filmstrip-cell').querySelector('svg')).not.toBeNull();
    delete thumbs.pdf;
  });
});
