/**
 * @file settingsSearch.test.ts
 * @description Tests the settings search filter: empty query, label, keyword and section matches, and all-words matching.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { SETTINGS_LABELS as labels } from './sections';
import { searchSettings } from './settingsSearch';

describe('searchSettings', () => {
  it('matches nothing for an empty query', () => {
    expect(searchSettings('  ', labels)).toEqual([]);
  });

  it('finds a row by its keywords', () => {
    expect(searchSettings('dark', labels).map((e) => e.label)).toEqual(['Theme']);
  });

  it('finds every row of a section by the section name', () => {
    expect(searchSettings('appearance', labels).map((e) => e.label)).toEqual(['Theme', 'Density', 'Recent items in the sidebar']);
  });

  it('finds the Photos settings by what they do', () => {
    expect(searchSettings('nominatim', labels).map((e) => e.label)).toEqual(['Place names']);
    expect(searchSettings('openstreetmap', labels).map((e) => e.label)).toEqual(['Map background']);
  });

  it('requires every word to match', () => {
    expect(searchSettings('compact density', labels)).toHaveLength(1);
    expect(searchSettings('webdav', labels).map((e) => e.section)).toEqual(['devices']);
    expect(searchSettings('sign out', labels).map((e) => e.section)).toEqual(['sign-in']);
    expect(searchSettings('compact zebra', labels)).toEqual([]);
  });
});
