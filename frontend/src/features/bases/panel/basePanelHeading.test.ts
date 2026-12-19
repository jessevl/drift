/**
 * @file basePanelHeading.test.ts
 * @description The base panel's heading follows what the panel shows: settings (named by the view's type, or a block's), a field, a record, else About.
 */
import { describe, expect, it } from 'vitest';
import { basePanelHeading } from './basePanelHeading';

describe('basePanelHeading', () => {
  it('names the open field over the record, the record over About', () => {
    expect(basePanelHeading({ field: { kind: 'field' }, settings: null, openRowId: 'r1' })).toBe('Field');
    expect(basePanelHeading({ field: { kind: 'new' }, settings: null, openRowId: null })).toBe('New field');
    expect(basePanelHeading({ field: null, settings: null, openRowId: 'r1' })).toBe('Record');
    expect(basePanelHeading({ field: null, settings: null, openRowId: null })).toBe('About this base');
  });

  it('names open settings after the view they belong to, over a record', () => {
    const view = { kind: 'view' } as const;
    expect(basePanelHeading({ field: null, settings: view, openRowId: 'r1', viewType: 'chart' })).toBe('Chart settings');
    expect(basePanelHeading({ field: null, settings: view, openRowId: null, viewType: 'pivot' })).toBe('Pivot settings');
    for (const type of ['grid', 'kanban', 'gallery', 'calendar', 'timeline', undefined]) expect(basePanelHeading({ field: null, settings: view, openRowId: null, viewType: type })).toBe('View settings');
    expect(basePanelHeading({ field: null, settings: { kind: 'block' }, openRowId: null, viewType: 'dashboard' })).toBe('Block settings');
  });
});
