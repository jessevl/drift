/**
 * @file TaskViewTools.test.tsx
 * @description Tests where the Tasks tools live: Group, Sort and Filter are one group in the docked bar (their values in their names, a dot while filters apply), with Find and New task; the view itself draws only the open panel, and on a phone the Find button.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StageToolsProvider } from '@frameer/shell/stageTools';
import { BarTools } from '@frameer/shell/BarTools';
import { useTaskViewTools } from './TaskViewTools';
import { LANDING_DEFAULTS } from './viewConfig';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/app/shell/useCreate', () => ({ useCreate: () => ({ run }) }));
const shell = vi.hoisted(() => ({ phone: false }));
vi.mock('@frameer/shell/useShellMode', async (original) => ({ ...(await original<typeof import('@frameer/shell/useShellMode')>()), useIsMobile: () => shell.phone }));

// Stable callbacks: the tools list depends on them, so new ones each render would re-register forever.
const onChange = vi.fn();
const onReset = vi.fn();

function Harness({ today, filters = 0 }: { today?: boolean; filters?: number }) {
  const base = LANDING_DEFAULTS.today;
  const view = { ...base, filters: { ...base.filters, priorities: Array.from({ length: filters }, () => 'High' as const) } };
  const drawn = useTaskViewTools({ view, onChange, onReset, tags: [], groupings: ['none', 'date'], today });
  return <div data-testid="view">{drawn}</div>;
}

const renderBoth = (props: Parameters<typeof Harness>[0]) =>
  render(
    <StageToolsProvider>
      <Harness {...props} />
      <BarTools />
    </StageToolsProvider>,
  );

describe('useTaskViewTools', () => {
  beforeEach(() => {
    shell.phone = false;
  });

  it('puts Group, Sort and Filter in the bar as one group, named with their values, and draws nothing in the view', () => {
    renderBoth({});
    const arrange = within(screen.getByRole('group', { name: 'Arrange' }));
    expect(arrange.getByRole('button', { name: 'Group: Due date' })).toBeInTheDocument();
    expect(arrange.getByRole('button', { name: /^Sort: / })).toBeInTheDocument();
    expect(arrange.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'View as' })).getByRole('button', { name: 'List' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Find a task' })).toBeInTheDocument();
    expect(screen.getByTestId('view')).toBeEmptyDOMElement();
  });

  it('gives Today no display switch and no Group or Sort, only Filter', () => {
    renderBoth({ today: true });
    expect(screen.queryByRole('button', { name: /^Group/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Sort/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'View as' })).toBeNull();
  });

  it('offers New task in the bar, on Today too, and names the applied filters on Filter', () => {
    renderBoth({ today: true, filters: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Filter: 1 applied' })).toBeInTheDocument();
  });

  it('opens the sort menu under its bar button', () => {
    renderBoth({});
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    expect(screen.getByRole('menu', { name: 'Sort by' })).toBeInTheDocument();
  });

  it('on a phone, which has no bar, draws the Find button for the quick-add row', () => {
    shell.phone = true;
    renderBoth({ today: true });
    expect(within(screen.getByTestId('view')).getByRole('button', { name: 'Find a task' })).toBeInTheDocument();
  });
});
