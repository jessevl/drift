/**
 * @file sidePanelConfig.test.ts
 * @description Tests the side panel's context and panel registry: every context shows one panel, with no tabs.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { getSidePanel, registerSidePanel, resolveSidePanelContext } from './sidePanelConfig';

const Empty = () => null;

describe('resolveSidePanelContext', () => {
  it('follows the route and the open item', () => {
    // Home is the drive's root.
    expect(resolveSidePanelContext('/')).toBe('drive');
    expect(resolveSidePanelContext('/drive')).toBe('drive');
    expect(resolveSidePanelContext('/tasks/inbox')).toBe('tasks');
    expect(resolveSidePanelContext('/i/x', makeItem({ id: 'x', type: 'page' }))).toBe('page');
    expect(resolveSidePanelContext('/i/x', makeItem({ id: 'x', type: 'tasks' }))).toBe('tasks');
    expect(resolveSidePanelContext('/i/x', makeItem({ id: 'x', type: 'whiteboard' }))).toBe('whiteboard');
    expect(resolveSidePanelContext('/i/x', makeItem({ id: 'x', type: 'folder' }))).toBe('folder');
    expect(resolveSidePanelContext('/i/x', makeItem({ id: 'x', type: 'file' }))).toBe('drive');
  });
});

describe('the panel registry', () => {
  it('shows the one-scroll info pane in the drive, folders, pages and whiteboards, and task details for tasks', () => {
    registerSidePanel({ id: 'info', label: 'Info', Component: Empty });
    registerSidePanel({ id: 'details', label: 'Details', Component: Empty });
    for (const context of ['none', 'drive', 'folder', 'page', 'whiteboard'] as const) expect(getSidePanel(context)?.id).toBe('info');
    expect(getSidePanel('tasks')?.id).toBe('details');
  });

  it('shows nothing for a context whose panel is not registered, and replaces a panel registered twice', () => {
    expect(getSidePanel('base')).toBeUndefined();
    registerSidePanel({ id: 'info', label: 'Details', Component: Empty });
    expect(getSidePanel('drive')?.label).toBe('Details');
    registerSidePanel({ id: 'info', label: 'Info', Component: Empty });
  });
});
