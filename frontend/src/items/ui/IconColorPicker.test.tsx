/**
 * @file IconColorPicker.test.tsx
 * @description Tests the icon and color picker: it picks a Lucide icon at once (no emoji), picks one of the ten hues by name, marks the stored color's hue, offers colors only for a selection, and resets.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IconColorPicker } from './IconColorPicker';

describe('IconColorPicker', () => {
  it('picks an icon from the grid, and offers no emoji', () => {
    const onIcon = vi.fn();
    render(<IconColorPicker icon="" color="" showIcon onColor={vi.fn()} onIcon={onIcon} />);
    expect(screen.queryByText('😀')).toBeNull();
    const choice = screen.getAllByRole('button', { pressed: false }).find((button) => button.getAttribute('aria-label') === 'Star');
    if (!choice) throw new Error('the Star icon is not offered');
    fireEvent.click(choice);
    expect(onIcon).toHaveBeenCalledWith('Star');
  });

  it('offers the ten hues by name and stores the hue name', () => {
    const onColor = vi.fn();
    render(<IconColorPicker icon="" color="" showIcon={false} onColor={onColor} onIcon={vi.fn()} />);
    expect(screen.getAllByRole('radio')).toHaveLength(10);
    fireEvent.click(screen.getByRole('radio', { name: 'Color Teal' }));
    expect(onColor).toHaveBeenCalledWith('teal');
  });

  it('marks the hue of an older hex color as chosen', () => {
    render(<IconColorPicker icon="" color="#ef4444" showIcon={false} onColor={vi.fn()} onIcon={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'Color Red' })).toHaveAttribute('aria-checked', 'true');
  });

  it('shows no icon grid for a selection', () => {
    render(<IconColorPicker icon="" color="" showIcon={false} onColor={vi.fn()} onIcon={vi.fn()} />);
    expect(screen.queryByPlaceholderText('Search icons')).toBeNull();
  });

  it('resets the color and the icon', () => {
    const onColor = vi.fn();
    const onIcon = vi.fn();
    render(<IconColorPicker icon="Rocket" color="green" showIcon onColor={onColor} onIcon={onIcon} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onColor).toHaveBeenCalledWith('');
    expect(onIcon).toHaveBeenCalledWith('');
  });

  it('is a fixed 400 by 468 box clamped to the viewport, with a nine column grid that fills it', () => {
    const { container } = render(<IconColorPicker icon="" color="" showIcon onColor={vi.fn()} onIcon={vi.fn()} />);
    const root = container.firstElementChild;
    expect(root?.className).toContain('h-[min(468px,calc(100vh-32px))]');
    expect(root?.className).toContain('w-[min(400px,calc(100vw-32px))]');
    const grid = container.querySelector<HTMLElement>('.grid');
    expect(grid?.style.gridTemplateColumns).toContain('repeat(9');
    // A short category keeps its rows at the top instead of spreading them over the box.
    expect(container.querySelector('[class*="content-start"]')).not.toBeNull();
  });
});
