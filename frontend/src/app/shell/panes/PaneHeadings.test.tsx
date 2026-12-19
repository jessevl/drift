/**
 * @file PaneHeadings.test.tsx
 * @description Tests the panes' headings: each view's name as the pane's heading with its "+" (the view's main action, a task list in Tasks), and none in Settings.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const run = vi.hoisted(() => vi.fn());
const runMain = vi.hoisted(() => vi.fn());
vi.mock('../useCreate', () => ({ useCreate: () => ({ run, runMain, view: 'drive' }) }));

const { ViewPaneHeading } = await import('./PaneHeadings');

beforeEach(() => {
  run.mockClear();
  runMain.mockClear();
});

describe('ViewPaneHeading', () => {
  it.each([
    ['drive', 'Drive', 'New folder'],
    ['photos', 'Photos', 'Upload photos'],
    ['pages', 'Pages', 'New page'],
    ['whiteboards', 'Whiteboards', 'New whiteboard'],
    ['bases', 'Bases', 'New base'],
  ] as const)('names the %s pane and runs the main action from its "+"', (view, title, add) => {
    render(<ViewPaneHeading view={view} docked />);
    expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: add }));
    expect(runMain).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });

  it('makes a task list from the Tasks pane, not a task', () => {
    render(<ViewPaneHeading view="tasks" docked />);
    expect(screen.getByRole('heading', { level: 2, name: 'Tasks' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New task list' }));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'tasks' }));
    expect(runMain).not.toHaveBeenCalled();
  });

  it('has nothing to add in Settings', () => {
    render(<ViewPaneHeading view="settings" docked />);
    expect(screen.getByRole('heading', { level: 2, name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the sync dot after the name while the pane docks, and not while it floats', () => {
    const { rerender } = render(<ViewPaneHeading view="drive" docked />);
    expect(screen.getByTestId('sync-dot')).toBeInTheDocument();
    rerender(<ViewPaneHeading view="drive" docked={false} />);
    expect(screen.queryByTestId('sync-dot')).toBeNull();
  });
});
