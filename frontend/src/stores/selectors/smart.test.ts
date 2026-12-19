/**
 * @file smart.test.ts
 * @description Smart folder selectors: stored folders from the snapshot, rail entries with overrides and hidden built-ins, the count style.
 */
import { describe, expect, it } from 'vitest';
import { BUILTINS } from '@/features/smart/builtins';
import { emptySmartDoc } from '@/items/smartDoc';
import { makeItem } from '@/test-utils/items';
import { countStyle, placedEntries, shownIn, smartEntries, smartItems } from './smart';

const none = { overrides: {}, hiddenBuiltins: {} };

describe('smartItems', () => {
  it('lists live smart folders by name', () => {
    const byId = Object.fromEntries(
      [
        makeItem({ id: 'b', type: 'smart', name: 'Beta.dsmart' }),
        makeItem({ id: 'a', type: 'smart', name: 'alpha.dsmart' }),
        makeItem({ id: 'gone', type: 'smart', name: 'Gone.dsmart', deleted: '2026-01-01' }),
        makeItem({ id: 'p', type: 'page', name: 'Page.dpage' }),
      ].map((item) => [item.id, item]),
    );
    expect(smartItems(byId).map((i) => i.id)).toEqual(['a', 'b']);
  });
});

describe('smartEntries and placedEntries', () => {
  const item = makeItem({ id: 's1', type: 'smart', name: 'Taxes.dsmart' });
  const doc = emptySmartDoc();

  it('lists the built-ins, then the stored folders whose rules were read', () => {
    const entries = smartEntries([item, makeItem({ id: 's2', type: 'smart', name: 'Broken.dsmart' })], { s1: doc, s2: null }, none);
    expect(entries.map((e) => e.name)).toEqual([...BUILTINS.map((b) => b.name), 'Taxes']);
    expect(entries.at(-1)?.builtin).toBe(false);
  });

  it('leaves out hidden built-ins', () => {
    const entries = smartEntries([], {}, { overrides: {}, hiddenBuiltins: { [BUILTINS[0]?.key ?? '']: true } });
    expect(entries.map((e) => e.name)).not.toContain(BUILTINS[0]?.name);
  });

  it('shows a folder on the rail by its default, unless the person chose otherwise', () => {
    const onRail = { ...doc, placement: { ...doc.placement, rail: true } };
    const entries = smartEntries([item], { s1: onRail }, none);
    expect(placedEntries(entries, 'rail', none).map((e) => e.key)).toContain('s1');
    const off = { overrides: { s1: { rail: false } }, hiddenBuiltins: {} };
    expect(placedEntries(entries, 'rail', off).map((e) => e.key)).not.toContain('s1');
    const quiet = doc;
    expect(shownIn({ key: 's1', doc: quiet }, 'rail', none)).toBe(false);
    expect(shownIn({ key: 's1', doc: quiet }, 'rail', { overrides: { s1: { rail: true } }, hiddenBuiltins: {} })).toBe(true);
  });

  it('lists every entry for \'all\', whatever its placement', () => {
    const entries = smartEntries([item], { s1: doc }, none);
    const off = { overrides: { s1: { rail: false } }, hiddenBuiltins: {} };
    expect(placedEntries(entries, 'all', off)).toHaveLength(entries.length);
  });
});

describe('countStyle', () => {
  const attention = { doc: { ...emptySmartDoc(), placement: { ...emptySmartDoc().placement, badge: 'attention' as const } } };
  it('is a coral pill only for attention with matches', () => {
    expect(countStyle(attention, 3)).toBe('attention');
    expect(countStyle(attention, 0)).toBe('quiet');
    expect(countStyle({ doc: emptySmartDoc() }, 3)).toBe('quiet');
    expect(countStyle(attention, undefined)).toBeNull();
  });
});
