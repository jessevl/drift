/**
 * @file lucideCatalogue.test.tsx
 * @description Tests Frameer's on-demand Lucide catalogue as the app uses it: an icon drawn by name shows an empty svg of the same size first and the drawing once the catalogue is in, an unknown name draws nothing, and a custom icon on a glyph's card appears after the load.
 * Used by: Vitest.
 */
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LucideIcon from '@frameer/components/ui/LucideIcon';
import { ItemGlyph } from '@/items/ItemGlyph';

describe('the Lucide catalogue', () => {
  it('holds the place of a named icon, then draws it', async () => {
    const { container } = render(<LucideIcon name="Rocket" size={20} />);
    const first = container.querySelector('svg');
    expect(first?.getAttribute('width')).toBe('20');
    await waitFor(() => expect(container.querySelector('svg.lucide-rocket, svg path')).not.toBeNull());
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('20');
  });

  it('draws nothing for a name the catalogue does not have', async () => {
    const { container } = render(<LucideIcon name="NoSuchIcon" size={20} />);
    await waitFor(() => expect(container.querySelector('svg')).toBeNull());
  });

  it('puts an item\'s custom icon on its glyph once the catalogue is in', async () => {
    const { container } = render(<ItemGlyph item={{ type: 'page', icon: 'Rocket' }} />);
    await waitFor(() => expect(container.querySelector('[data-glyph] svg svg')).not.toBeNull());
  });
});
