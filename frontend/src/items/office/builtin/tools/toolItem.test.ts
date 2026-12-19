/**
 * @file toolItem.test.ts
 * @description Which tools leave the editors' tool row when it is too narrow (fitTools): the ones marked to go first, in their order, then from the end; separators never stand alone.
 */
import { describe, expect, it } from 'vitest';
import { fitTools, isCurrent, separator, type ToolItem } from './toolItem';

const tool = (id: string, drop?: number): ToolItem => ({ id, drop });
const items: ToolItem[] = [tool('undo'), tool('redo'), separator('s1'), tool('bold'), tool('script', 2), separator('s2'), tool('link'), tool('clear', 1)];
const width = () => 40;

describe('fitTools', () => {
  it('keeps every tool when there is room', () => {
    expect(fitTools(items, width, 1000, 40).size).toBe(0);
  });

  it('drops the marked tools first, lowest mark first', () => {
    // Eight places of 40 px: 320. With More (40) and 300 of room, two tools must go: the marked ones.
    const hidden = fitTools(items, width, 300, 40);
    expect([...hidden].filter((id) => id !== 's1' && id !== 's2')).toEqual(['clear', 'script']);
  });

  it('then drops from the end and hides a separator left alone', () => {
    const hidden = fitTools(items, width, 180, 40);
    expect(hidden.has('link')).toBe(true);
    expect(hidden.has('s2')).toBe(true);
    expect(hidden.has('undo')).toBe(false);
  });
});

describe('isCurrent', () => {
  it('matches an option by any of its arguments', () => {
    expect(isCurrent({ styleId: 'Heading1' }, 'Heading1')).toBe(true);
    expect(isCurrent({ styleId: 'Title' }, 'Heading1')).toBe(false);
    expect(isCurrent({ value: 240 }, null)).toBe(false);
  });
});
