/**
 * @file ToolRail.test.tsx
 * @description The tool rail: every tool is a labelled tab with its icon, the chosen one is selected, the arrow keys move between tools (wrapping), and a tool with changes is marked.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ToolRail } from './ToolRail';
import type { ToolId } from './toolList';

function Harness() {
  const [tool, setTool] = useState<ToolId>('light');
  return <ToolRail active={tool} onSelect={setTool} edited={(id) => id === 'crop'} />;
}

describe('ToolRail', () => {
  it('shows every tool and moves with the arrow keys', () => {
    render(<Harness />);
    expect(screen.getAllByRole('tab')).toHaveLength(8);
    expect(screen.getByRole('tab', { name: 'Light' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Light' }), { key: 'ArrowDown' });
    expect(screen.getByRole('tab', { name: 'Color' })).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Color' }));
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Color' }), { key: 'End' });
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Masks' }), { key: 'ArrowDown' });
    expect(screen.getByRole('tab', { name: 'Looks' })).toHaveAttribute('aria-selected', 'true');
  });

  it('marks the tools that hold changes and names their keys', () => {
    render(<Harness />);
    expect(screen.getByRole('tab', { name: /Crop/ })).toHaveAccessibleName('Crop, edited');
    expect(screen.getByRole('tab', { name: /Crop/ })).toHaveAttribute('title', 'Crop (C or 6)');
  });
});
