/**
 * @file KanbanView.test.tsx
 * @description Tests the empty column of the task board: Upcoming's day columns say "<Day> is free", other empty columns say "Nothing here".
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { KanbanView } from './KanbanView';

const noop = () => undefined;

function board(groups: { key: string; label: string }[], groupBy: 'date' | 'priority', upcoming: boolean) {
  return render(
    <KanbanView
      groups={groups.map((g) => ({ ...g, tasks: [] }))}
      groupBy={groupBy}
      upcoming={upcoming}
      today={dayjs('2026-10-21')}
      openTaskId={null}
      selectedIds={new Set()}
      members={new Map()}
      onOpen={noop}
      onToggle={noop}
      onSelectClick={() => false}
      onContextMenu={noop}
      onDropOnGroup={noop}
      onReorder={noop}
      dragIds={(id) => [id]}
    />,
  );
}

describe('task board empty column', () => {
  it('names the day in Upcoming', () => {
    board([{ key: 'day:2026-10-22', label: 'Tomorrow' }, { key: 'day:2026-10-23', label: 'Friday' }], 'date', true);
    expect(screen.getByText('Tomorrow is free')).toBeInTheDocument();
    expect(screen.getByText('Friday is free')).toBeInTheDocument();
  });

  it('keeps the generic line for other columns', () => {
    board([{ key: 'p1', label: 'High' }], 'priority', false);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });
});
