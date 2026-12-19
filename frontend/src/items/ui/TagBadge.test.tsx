/**
 * @file TagBadge.test.tsx
 * @description Tests that a tag badge takes its colors from the tag's name, case-insensitively.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { tagHue } from '@/items/tagColor';
import { TagBadge } from './TagBadge';

describe('TagBadge', () => {
  it('uses the palette its name hashes to', () => {
    render(<TagBadge tag="Work" />);
    const hue = tagHue('work');
    expect(screen.getByText('Work').parentElement).toHaveStyle({ color: `var(--hue-${hue}-ink)` });
  });
});
