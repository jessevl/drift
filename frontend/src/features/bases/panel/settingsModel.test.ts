/**
 * @file settingsModel.test.ts
 * @description The parts of each view type's settings, which dashboard blocks have settings, and the names blocks go by in the breadcrumb.
 */
import { describe, expect, it } from 'vitest';
import { blockName, hasBlockSettings, viewSettingsParts } from './settingsModel';

describe('viewSettingsParts', () => {
  it('gives a chart and a pivot their own settings, the card views their layout, and every listing its fields and colors', () => {
    expect(viewSettingsParts('chart')).toEqual(['chart']);
    expect(viewSettingsParts('pivot')).toEqual(['pivot']);
    expect(viewSettingsParts('grid')).toEqual(['fields', 'colors']);
    for (const type of ['kanban', 'gallery', 'calendar', 'timeline'] as const) expect(viewSettingsParts(type)).toEqual(['layout', 'fields', 'colors']);
    expect(viewSettingsParts('form')).toEqual([]);
    expect(viewSettingsParts('dashboard')).toEqual([]);
  });
});

describe('blocks', () => {
  it('opens settings for chart and pivot blocks only', () => {
    expect(hasBlockSettings({ kind: 'chart' })).toBe(true);
    expect(hasBlockSettings({ kind: 'pivot' })).toBe(true);
    for (const kind of ['text', 'slice', 'image'] as const) expect(hasBlockSettings({ kind })).toBe(false);
  });

  it('names a chart block by its title, else by what it is', () => {
    expect(blockName({ kind: 'chart', spec: { title: ' Spent this month ' } })).toBe('Spent this month');
    expect(blockName({ kind: 'chart', spec: { title: '' } })).toBe('Untitled chart');
    expect(blockName({ kind: 'chart', spec: undefined })).toBe('Untitled chart');
    expect(blockName({ kind: 'pivot', spec: {} })).toBe('Pivot');
  });
});
