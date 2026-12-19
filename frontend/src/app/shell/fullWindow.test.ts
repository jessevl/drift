/**
 * @file fullWindow.test.ts
 * @description Full window hides the pane and the side panel, brings back what showed before, is left by reopening either one, and answers only to Ctrl/Cmd+Shift+\.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useNavigationStore } from '@/stores/navigationStore';
import { useUIStore } from '@/stores/uiStore';
import { isFullWindow, isFullWindowChord, toggleFullWindow } from './fullWindow';

const shown = () => ({ pane: !useUIStore.getState().paneCollapsed, panel: useNavigationStore.getState().sidePanelOpen });

beforeEach(() => {
  useUIStore.getState().resetUI();
  useNavigationStore.getState().setSidePanelOpen(true);
});

describe('full window', () => {
  it('hides the pane and the panel, and brings both back', () => {
    toggleFullWindow();
    expect(shown()).toEqual({ pane: false, panel: false });
    expect(isFullWindow(useUIStore.getState().paneCollapsed, useNavigationStore.getState().sidePanelOpen)).toBe(true);
    toggleFullWindow();
    expect(shown()).toEqual({ pane: true, panel: true });
    expect(useUIStore.getState().fullWindowRestore).toBeNull();
  });

  it('brings back only what showed before', () => {
    useNavigationStore.getState().setSidePanelOpen(false);
    toggleFullWindow();
    expect(shown()).toEqual({ pane: false, panel: false });
    toggleFullWindow();
    expect(shown()).toEqual({ pane: true, panel: false });
  });

  it('is left by reopening a panel, and leaving shows both when neither showed', () => {
    toggleFullWindow();
    useNavigationStore.getState().setSidePanelOpen(true);
    expect(isFullWindow(useUIStore.getState().paneCollapsed, useNavigationStore.getState().sidePanelOpen)).toBe(false);
    useUIStore.setState({ paneCollapsed: true, fullWindowRestore: null });
    useNavigationStore.getState().setSidePanelOpen(false);
    toggleFullWindow();
    expect(shown()).toEqual({ pane: true, panel: true });
  });

  it('answers to Ctrl/Cmd+Shift+\\ only', () => {
    const key = (over: Partial<KeyboardEvent>) => ({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, key: '', code: '', ...over });
    expect(isFullWindowChord(key({ ctrlKey: true, shiftKey: true, key: '|', code: 'Backslash' }))).toBe(true);
    expect(isFullWindowChord(key({ metaKey: true, shiftKey: true, key: '|', code: 'Backslash' }))).toBe(true);
    expect(isFullWindowChord(key({ ctrlKey: true, key: '\\', code: 'Backslash' }))).toBe(false);
    expect(isFullWindowChord(key({ shiftKey: true, key: '|', code: 'Backslash' }))).toBe(false);
  });
});
