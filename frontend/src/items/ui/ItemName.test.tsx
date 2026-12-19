/**
 * @file ItemName.test.tsx
 * @description Tests that a name is drawn in full with its extension dimmed, and that folders have none.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ItemName } from './ItemName';

describe('ItemName', () => {
  it('dims the extension of a native item in Drive and of an uploaded file everywhere', () => {
    const { container } = render(
      <>
        <ItemName name="Budget.dpage" type="page" context="drive" />
        <ItemName name="report.pdf" type="file" />
      </>,
    );
    expect(screen.getByText('.dpage')).toHaveClass('font-normal', 'text-[var(--ink-2)]');
    expect(screen.getByText('.pdf')).toHaveClass('text-[var(--ink-2)]');
    expect(container).toHaveTextContent('Budget.dpagereport.pdf');
  });

  it('hides a native extension outside Drive', () => {
    const { container } = render(<ItemName name="Groceries.dtasks" type="tasks" />);
    expect(container).toHaveTextContent('Groceries');
    expect(container).not.toHaveTextContent('.dtasks');
  });

  it('draws a folder name without a dimmed part', () => {
    const { container } = render(<ItemName name="Photos.2026" type="folder" />);
    expect(container.querySelector('.font-normal')).toBeNull();
    expect(container).toHaveTextContent('Photos.2026');
  });
});
