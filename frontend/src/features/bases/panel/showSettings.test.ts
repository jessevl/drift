/**
 * @file showSettings.test.ts
 * @description Opening settings opens the side panel; a Settings button toggles its own settings and replaces others; whether settings show needs the panel open and the same view or block.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { settingsShown, showSettings, toggleSettings } from './showSettings';

describe('showSettings', () => {
  beforeEach(() => {
    useBaseRecordStore.getState().release('b1');
    useBaseRecordStore.getState().publish('b1', []);
    useNavigationStore.getState().setSidePanelOpen(false);
  });

  it('opens the settings and the panel', () => {
    showSettings({ kind: 'view', viewId: 'v1', section: 'layout' });
    expect(useBaseRecordStore.getState().settings).toEqual({ kind: 'view', viewId: 'v1', section: 'layout' });
    expect(useNavigationStore.getState().sidePanelOpen).toBe(true);
  });

  it('toggles a button’s own settings, and replaces other settings', () => {
    toggleSettings({ kind: 'block', viewId: 'v2', blockId: 'k1' });
    toggleSettings({ kind: 'block', viewId: 'v2', blockId: 'k2' });
    expect(useBaseRecordStore.getState().settings).toEqual({ kind: 'block', viewId: 'v2', blockId: 'k2' });
    toggleSettings({ kind: 'block', viewId: 'v2', blockId: 'k2' });
    expect(useBaseRecordStore.getState().settings).toBeNull();
    // With the panel closed, the button opens them again rather than closing them unseen.
    showSettings({ kind: 'view', viewId: 'v1' });
    useNavigationStore.getState().setSidePanelOpen(false);
    toggleSettings({ kind: 'view', viewId: 'v1' });
    expect(useBaseRecordStore.getState().settings).toEqual({ kind: 'view', viewId: 'v1' });
    expect(useNavigationStore.getState().sidePanelOpen).toBe(true);
  });

  it('says which settings show', () => {
    const view = { kind: 'view', viewId: 'v1' } as const;
    expect(settingsShown(view, true, { kind: 'view', viewId: 'v1' })).toBe(true);
    expect(settingsShown({ ...view, section: 'colors' }, true, view)).toBe(true);
    expect(settingsShown(view, false, view)).toBe(false);
    expect(settingsShown(view, true, { kind: 'view', viewId: 'v2' })).toBe(false);
    expect(settingsShown(null, true, view)).toBe(false);
    expect(settingsShown({ kind: 'block', viewId: 'v1', blockId: 'k1' }, true, view)).toBe(false);
    expect(settingsShown({ kind: 'block', viewId: 'v1', blockId: 'k1' }, true, { kind: 'block', viewId: 'v1', blockId: 'k2' })).toBe(false);
  });
});
