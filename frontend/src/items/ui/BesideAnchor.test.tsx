/**
 * @file BesideAnchor.test.tsx
 * @description The popover must render on document.body, not inside the rail that would clip it.
 */
import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { BesideAnchor } from './BesideAnchor';

describe('BesideAnchor', () => {
  it('renders its children in a fixed layer on document.body', () => {
    const anchor = createRef<HTMLDivElement>();
    const { container } = render(
      <div ref={anchor} style={{ overflow: 'auto' }}>
        <BesideAnchor anchor={anchor} align="top">
          <p>Menu</p>
        </BesideAnchor>
      </div>,
    );
    const menu = screen.getByText('Menu');
    expect(container.contains(menu)).toBe(false);
    expect(menu.parentElement?.className).toContain('fixed');
    expect(menu.parentElement?.parentElement).toBe(document.body);
  });
});
