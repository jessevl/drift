/**
 * @file aiEntries.test.ts
 * @description Compass's results go below the exact matches and above Commands, People and Create; an item listed above is not repeated, photos found by picture show their picture.
 */
import { describe, expect, it } from 'vitest';
import type { MeaningHit } from '@/api/compassApi';
import { withAiEntries } from './aiEntries';
import type { PaletteEntry } from './paletteEntries';

const hit = (id: string, over: Partial<MeaningHit> = {}): MeaningHit => ({ id, name: `${id}.dpage`, type: 'page', parent: '', path: '', icon: '', color: '', match: 'content', score: 0.84, folders: ['Home'], ...over });
const exact: PaletteEntry = { id: 'item-a', group: 'Best match', scope: 'pages', title: 'a', action: { kind: 'open', id: 'a', type: 'page' } };
const command: PaletteEntry = { id: 'cmd', group: 'Commands', scope: 'commands', title: 'Go to Photos', action: { kind: 'go', to: '/drive/photos' } };

describe('withAiEntries', () => {
  it('puts meaning and picture matches between the exact matches and the commands, without repeats', () => {
    const out = withAiEntries([exact, command], [hit('a'), hit('b')], [hit('b'), hit('p', { type: 'file', mime: 'image/jpeg', thumbs: { s: 'x' } })]);
    expect(out.map((e) => e.id)).toEqual(['item-a', 'ai-meaning-b', 'ai-picture-p', 'cmd']);
    expect(out[1]?.group).toBe('By meaning');
    expect(out[1]?.subtitle).toBe('Home');
    expect(out[2]?.group).toBe('By picture');
    expect(out[2]?.thumbs).toEqual({ s: 'x' });
  });
  it('changes nothing without results', () => {
    expect(withAiEntries([exact, command], [], [])).toEqual([exact, command]);
  });
});
