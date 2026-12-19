/**
 * @file BarTools.test.tsx
 * @description Tests the bar's tools (Frameer's BarTools as Drift uses them): the side panel toggle, the tools a view registers and removes, active and dot states, the toggles' effects, and the toggle leaving while the panel is open.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Filter, LayoutGrid } from '@/items/icons/lucide';
import { useMemo } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavigationStore } from '@/stores/navigationStore';
import { useUIStore } from '@/stores/uiStore';
import { BarTools, PanelToggle } from '@frameer/shell/BarTools';
import { StageToolsProvider, useStageTools } from '@frameer/shell/stageTools';

/** Drift's toggle: Frameer's button over the navigation store. */
function Toggle() {
  const open = useNavigationStore((s) => s.sidePanelOpen);
  const toggle = useNavigationStore((s) => s.toggleSidePanel);
  return <PanelToggle open={open} onToggle={toggle} />;
}

function ViewWithTools({ onFilter, filtered }: { onFilter: () => void; filtered: boolean }) {
  const tools = useMemo(
    () => [
      { id: 'filter', label: 'Filter', icon: Filter, onClick: onFilter, dot: filtered },
      { id: 'grid', label: 'Grid view', icon: LayoutGrid, onClick: () => undefined, active: true },
    ],
    [onFilter, filtered],
  );
  useStageTools(tools);
  return null;
}

beforeEach(() => {
  useNavigationStore.setState({ sidePanelOpen: false });
  useUIStore.setState({ paletteOpen: false });
});

function AddTool() {
  const tools = useMemo(() => [{ id: 'new', label: 'New whiteboard', text: 'New whiteboard', icon: LayoutGrid, onClick: () => undefined }], []);
  useStageTools(tools);
  return null;
}

describe('BarTools', () => {
  it('draws a primary add button with one icon, never a plus beside a type icon', () => {
    render(
      <StageToolsProvider>
        <AddTool />
        <BarTools panelToggle={<Toggle />} />
      </StageToolsProvider>,
    );
    const button = screen.getByRole('button', { name: 'New whiteboard' });
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(button).toHaveTextContent('New whiteboard');
  });

  it('always offers the side panel toggle, and no search (it lives on the rail)', () => {
    render(
      <StageToolsProvider>
        <BarTools panelToggle={<Toggle />} />
      </StageToolsProvider>,
    );
    expect(screen.getByRole('toolbar', { name: 'Tools' })).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Show side panel']);
  });

  it('draws the tools a view registers before the side panel, and removes them with the view', () => {
    const onFilter = vi.fn();
    const { rerender } = render(
      <StageToolsProvider>
        <ViewWithTools onFilter={onFilter} filtered />
        <BarTools panelToggle={<Toggle />} />
      </StageToolsProvider>,
    );
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Filter', 'Grid view', 'Show side panel']);
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(onFilter).toHaveBeenCalledTimes(1);

    rerender(
      <StageToolsProvider>
        <BarTools panelToggle={<Toggle />} />
      </StageToolsProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull();
  });

  it('toggles the side panel', () => {
    render(
      <StageToolsProvider>
        <BarTools panelToggle={<Toggle />} />
      </StageToolsProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show side panel' }));
    expect(useNavigationStore.getState().sidePanelOpen).toBe(true);
    expect(screen.getByRole('button', { name: 'Hide side panel' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaves the side panel toggle out when it sits above the open panel', () => {
    render(
      <StageToolsProvider>
        <BarTools />
      </StageToolsProvider>,
    );
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('draws an add tool as a labelled button, with a chevron menu button when it splits', () => {
    const onAdd = vi.fn();
    const onMore = vi.fn();
    function AddView() {
      const tools = useMemo(() => [{ id: 'add', label: 'New folder', text: 'New folder', icon: Filter, onClick: onAdd, split: { label: 'More create options', onClick: onMore } }], []);
      useStageTools(tools);
      return null;
    }
    render(
      <StageToolsProvider>
        <AddView />
        <BarTools />
      </StageToolsProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const more = screen.getByRole('button', { name: 'More create options' });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    fireEvent.click(more);
    expect(onMore).toHaveBeenCalledTimes(1);
  });
  it('draws an icon-only switch with the label as its name, and pills with their icon, value and count', () => {
    function IconView() {
      const tools = useMemo(
        () => [
          { id: 'list', label: 'List', line: 'list' as const, section: 'View as', active: true, onClick: () => undefined },
          { id: 'board', label: 'Board', line: 'list' as const, section: 'View as', onClick: () => undefined },
          { id: 'group', label: 'Group', value: 'Due date', line: 'group' as const, pill: true, onClick: () => undefined },
          { id: 'filter', label: 'Filter', line: 'filter' as const, pill: true, count: 2, countBadge: true, onClick: () => undefined },
        ],
        [],
      );
      useStageTools(tools);
      return null;
    }
    render(
      <StageToolsProvider>
        <IconView />
        <BarTools />
      </StageToolsProvider>,
    );
    const group = within(screen.getByRole('group', { name: 'View as' }));
    expect(group.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    expect(group.queryByText('List')).toBeNull();
    expect(group.getByRole('button', { name: 'Board' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Group/ })).toHaveTextContent('GroupDue date');
    expect(screen.getByRole('button', { name: /^Filter/ })).toHaveTextContent('Filter2');
  });

  it('draws neighbouring tools of one section as a written-out switch, the current one pressed', () => {
    const onAlbums = vi.fn();
    function SwitchView() {
      const tools = useMemo(
        () => [
          { id: 'timeline', label: 'Timeline', icon: Filter, section: 'Photos sections', active: true, onClick: () => undefined },
          { id: 'albums', label: 'Albums', icon: LayoutGrid, section: 'Photos sections', onClick: onAlbums },
          { id: 'filter', label: 'Filter', icon: Filter, onClick: () => undefined },
        ],
        [],
      );
      useStageTools(tools);
      return null;
    }
    render(
      <StageToolsProvider>
        <SwitchView />
        <BarTools />
      </StageToolsProvider>,
    );
    const group = within(screen.getByRole('group', { name: 'Photos sections' }));
    expect(group.getByRole('button', { name: 'Timeline' })).toHaveAttribute('aria-pressed', 'true');
    expect(group.getByText('Albums')).toBeVisible();
    fireEvent.click(group.getByRole('button', { name: 'Albums' }));
    expect(onAlbums).toHaveBeenCalledTimes(1);
    expect(group.queryByRole('button', { name: 'Filter' })).toBeNull();
  });

  it('draws a switch as words only, and Share as a coral pill and Sort as an outlined pill with a dot', () => {
    function MixedView() {
      const tools = useMemo(
        () => [
          { id: 'a', label: 'List', icon: LayoutGrid, section: 'View', active: true, onClick: () => undefined },
          { id: 'b', label: 'Grid', icon: LayoutGrid, section: 'View', onClick: () => undefined },
          { id: 'sort', label: 'Sort', icon: Filter, pill: true, dot: true, onClick: () => undefined },
          { id: 'share', label: 'Share', icon: Filter, primary: true, onClick: () => undefined },
        ],
        [],
      );
      useStageTools(tools);
      return null;
    }
    render(
      <StageToolsProvider>
        <MixedView />
        <BarTools />
      </StageToolsProvider>,
    );
    const switchGroup = screen.getByRole('group', { name: 'View' });
    expect(switchGroup.querySelectorAll('svg')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Share' }).className).toContain('bg-[var(--coral-strong)]');
    expect(screen.getByRole('button', { name: 'Sort' }).className).not.toContain('bg-[var(--coral-strong)]');
    expect(screen.getByRole('button', { name: 'Sort' }).querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('draws a switch of line drawings as icon-only segments, the pressed one in coral ink, Share with its count and New with the inverted new drawing', () => {
    function DriveView() {
      const tools = useMemo(
        () => [
          { id: 'a', label: 'List', line: 'list' as const, section: 'View', active: true, onClick: () => undefined },
          { id: 'b', label: 'Visual', line: 'visual' as const, section: 'View', onClick: () => undefined },
          { id: 'share', label: 'Share', line: 'share' as const, count: 2, pill: true, onClick: () => undefined },
          { id: 'add', label: 'New folder', text: 'New', onClick: () => undefined, split: { label: 'More create options', onClick: () => undefined } },
        ],
        [],
      );
      useStageTools(tools);
      return null;
    }
    render(
      <StageToolsProvider>
        <DriveView />
        <BarTools />
      </StageToolsProvider>,
    );
    const group = screen.getByRole('group', { name: 'View' });
    expect(within(group).getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'List' }).className).toContain('text-[var(--coral-ink)]');
    expect(within(group).getByRole('button', { name: 'Visual' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(group).getByRole('button', { name: 'List' }).querySelector('[data-line="list"]')).not.toBeNull();
    expect(within(group).queryByText('List')).toBeNull();
    const share = screen.getByRole('button', { name: /Share/ });
    expect(share.querySelector('[data-line="share"]')).not.toBeNull();
    expect(share).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: 'New folder' }).querySelector('[data-line="newon"]')).not.toBeNull();
  });

  it('puts the trailing content after the view tools and before the panel toggle', () => {
    render(
      <StageToolsProvider>
        <ViewWithTools onFilter={() => undefined} filtered={false} />
        <BarTools panelToggle={<Toggle />} trailing={<button type="button">Focus</button>} />
      </StageToolsProvider>,
    );
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names.indexOf('Focus')).toBeGreaterThan(names.indexOf('Grid view'));
    expect(names.indexOf('Focus')).toBeLessThan(names.indexOf('Show side panel'));
  });
});
