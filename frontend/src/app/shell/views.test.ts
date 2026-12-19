/**
 * @file views.test.ts
 * @description Tests the view definitions (from the registry; Home belongs to the Drive) and the path helpers.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { folderIdOfPath, getView, isSettingsPath, isTaskFilter, itemIdOfPath, VIEWS, viewOfItemType, viewOfPath } from './views';

describe('VIEWS', () => {
  it('lists the rail order after Search, the Drive leading to Home and Photos next to it', () => {
    expect(VIEWS.map((v) => v.id)).toEqual(['drive', 'photos', 'pages', 'tasks', 'whiteboards', 'bases']);
    expect(VIEWS.map((v) => v.to)).toEqual(['/', '/drive/photos', '/pages', '/tasks', '/whiteboards', '/bases']);
  });

  it('gives every view a pane', () => {
    expect(VIEWS.filter((v) => v.hasPane).map((v) => v.id)).toEqual(['drive', 'photos', 'pages', 'tasks', 'whiteboards', 'bases']);
  });

  it('finds a view by id', () => {
    expect(getView('tasks').label).toBe('Tasks');
  });
});

describe('viewOfPath', () => {
  it.each([
    ['/', 'drive'],
    ['/drive', 'drive'],
    ['/drive/f/abc', 'drive'],
    ['/drive/trash', 'drive'],
    ['/drive/photos', 'photos'],
    ['/drive/photos/albums', 'photos'],
    ['/drive/photos/memory/abc', 'photos'],
    ['/drive/photos/people/abc', 'photos'],
    ['/pages', 'pages'],
    ['/tasks/today', 'tasks'],
    ['/whiteboards', 'whiteboards'],
    ['/bases', 'bases'],
    ['/settings', 'settings'],
    ['/settings/storage', 'settings'],
    ['/something-else', 'drive'],
  ])('%s belongs to %s', (path, view) => {
    expect(viewOfPath(path)).toBe(view);
  });

  it('places an item in the view of its type, and in the drive when the type is not known', () => {
    expect(viewOfPath('/i/x', 'page')).toBe('pages');
    expect(viewOfPath('/i/x', 'tasks')).toBe('tasks');
    expect(viewOfPath('/i/x', 'whiteboard')).toBe('whiteboards');
    expect(viewOfPath('/i/x', 'base')).toBe('bases');
    expect(viewOfPath('/i/x', 'album')).toBe('photos');
    expect(viewOfPath('/i/x', 'file')).toBe('drive');
    expect(viewOfPath('/i/x')).toBe('drive');
    expect(viewOfItemType('folder')).toBe('drive');
  });
});

describe('Settings', () => {
  it('is a view with a pane that the rail does not list among the views', () => {
    expect(getView('settings')).toMatchObject({ label: 'Settings', to: '/settings', hasPane: true });
    expect(VIEWS.map((view) => view.id)).not.toContain('settings');
  });

  it('knows its paths', () => {
    expect(isSettingsPath('/settings')).toBe(true);
    expect(isSettingsPath('/settings/account')).toBe(true);
    expect(isSettingsPath('/settingsx')).toBe(false);
    expect(isSettingsPath('/drive')).toBe(false);
  });
});

describe('path ids', () => {
  it('reads the item and folder ids, decoding them', () => {
    expect(itemIdOfPath('/i/abc123')).toBe('abc123');
    expect(itemIdOfPath('/i/a%20b/extra')).toBe('a b');
    expect(itemIdOfPath('/drive/f/abc')).toBeNull();
    expect(folderIdOfPath('/drive/f/abc')).toBe('abc');
    expect(folderIdOfPath('/drive')).toBeNull();
  });

  it('knows the task filters', () => {
    expect(['inbox', 'today', 'upcoming', 'all'].every(isTaskFilter)).toBe(true);
    expect(isTaskFilter('nonsense')).toBe(false);
  });
});
