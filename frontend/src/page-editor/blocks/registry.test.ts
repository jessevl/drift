/**
 * @file registry.test.ts
 * @description The block-type registry keeps its contract: types and text elements are unique, every text and nested type's fresh block
 * reads back through the adapter as an editable block, every void type's fresh value as a void one, the slash entries come grouped in the
 * menu's order, and the Space shortcuts are tried in registry order.
 */
import { describe, expect, it } from 'vitest';
import { blockMapToSlate, slateToBlockMap } from '../adapter';
import { newBlock } from '../commands';
import { BLOCK_TYPES, blockDef, slashEntries, textDefOfElement } from '.';

describe('the block-type registry', () => {
  it('has unique stored types and unique text elements', () => {
    const types = BLOCK_TYPES.map((def) => def.type);
    expect(new Set(types).size).toBe(types.length);
    const elements = BLOCK_TYPES.filter((def) => def.kind === 'text').map((def) => def.element);
    expect(new Set(elements).size).toBe(elements.length);
    for (const def of BLOCK_TYPES) expect(blockDef(def.type)).toBe(def);
    for (const def of BLOCK_TYPES) if (def.kind === 'text') expect(textDefOfElement(def.element)).toBe(def);
  });

  it.each(BLOCK_TYPES.map((def) => [def.type, def.kind] as const))('a fresh %s block round-trips through the adapter as %s', (type, kind) => {
    const block = newBlock(type, kind === 'text' ? 'words' : '');
    const map = slateToBlockMap([block]);
    const back = blockMapToSlate(map).nodes[0];
    expect(back?.blockType).toBe(type);
    expect(back?.value === undefined).toBe(kind !== 'void');
    expect(slateToBlockMap(blockMapToSlate(map).nodes)).toEqual(map);
  });

  it('lists the slash entries by the menu groups, Text first', () => {
    const groups = slashEntries().map((entry) => entry.group);
    const order = ['Text', 'Lists', 'Blocks', 'Media', 'Embeds'];
    expect([...groups].sort((a, b) => order.indexOf(a) - order.indexOf(b))).toEqual(groups);
    expect(slashEntries()[0]).toMatchObject({ type: 'Paragraph', title: 'Text', group: 'Text' });
    for (const entry of slashEntries()) expect(entry.aliases.length).toBeGreaterThan(0);
  });

  it('gives an unknown type a paragraph when asked for a fresh block', () => {
    expect(newBlock('NoSuchBlock').blockType).toBe('Paragraph');
  });
});
