/**
 * @file smartChips.test.ts
 * @description Tests the chips of a smart folder card: kinds, rules, scope and the "+N" overflow.
 */
import { describe, expect, it } from 'vitest';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';
import { smartChips } from './smartChips';

function docWith(patch: Partial<SmartDoc>): SmartDoc {
  return { ...emptySmartDoc(), ...patch };
}

describe('smartChips', () => {
  it('says Everything for an empty question', () => {
    expect(smartChips(emptySmartDoc())).toEqual(['Everything']);
  });

  it('lists the kinds, the rules and the scope', () => {
    const doc = docWith({
      show: ['file'],
      scope: { kind: 'folder', folder: 'f1', subtree: true },
      root: { op: 'all', rules: [{ field: 'tag', op: 'has_any', value: ['invoice'] }] },
    });
    expect(smartChips(doc, { folder: () => 'Scans' })).toEqual(['Files', 'Tagged invoice', 'In Scans']);
  });

  it('folds the rest into one +N chip', () => {
    const rules = ['a', 'b', 'c', 'd', 'e'].map((tag) => ({ field: 'tag' as const, op: 'has_any' as const, value: [tag] }));
    const chips = smartChips(docWith({ root: { op: 'all', rules } }));
    expect(chips).toHaveLength(4);
    expect(chips[3]).toBe('+2');
  });
});
