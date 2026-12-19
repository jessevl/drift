/**
 * @file HighlightMenu.test.tsx
 * @description Tests the highlight menu: six favourites up front, all ten hues after "More", translucent marker values for highlights and token references for text colors.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HighlightMenu } from './HighlightMenu';

function setup() {
  const onHighlight = vi.fn();
  const onTextColor = vi.fn();
  const onRemove = vi.fn();
  render(<HighlightMenu onHighlight={onHighlight} onTextColor={onTextColor} onRemove={onRemove} />);
  return { onHighlight, onTextColor, onRemove };
}

describe('HighlightMenu', () => {
  it('offers six favourites, and all ten after More', () => {
    setup();
    expect(screen.getAllByRole('button', { name: /^Highlight / })).toHaveLength(6);
    expect(screen.getByRole('button', { name: 'Highlight Yellow' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Highlight Teal' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('button', { name: 'Highlight Teal' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Highlight / })).toHaveLength(10);
  });

  it('stores the translucent marker of the hue for a highlight', () => {
    const { onHighlight } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Highlight Yellow' }));
    expect(onHighlight).toHaveBeenCalledWith({ backgroundColor: 'rgba(250,214,60,.42)' });
  });

  it('stores the hue ink as a token reference for a text color', () => {
    const { onTextColor } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Text color' }));
    fireEvent.click(screen.getByRole('button', { name: 'Text Blue' }));
    expect(onTextColor).toHaveBeenCalledWith({ color: 'var(--hue-blue-ink)' });
  });

  it('removes the mark', () => {
    const { onRemove } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Remove highlight' }));
    expect(onRemove).toHaveBeenCalled();
  });
});
