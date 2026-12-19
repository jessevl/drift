/**
 * @file mentions.test.ts
 * @description The `@` mention helpers: segments, plain text, tokens, the query at the caret, insertion and the members a long text mentions.
 */
import { describe, expect, it } from 'vitest';
import { insertMention, mentionedMembers, mentionQuery, mentionSegments, mentionToken, plainComment } from './mentions';

const ana = 'anaanaanaanaana';
const page = 'pagepagepagepag';

describe('comment tokens', () => {
  const body = `Over to @[Ana](user:${ana}), see @[Plan](item:${page}).`;

  it('splits a comment into text, mentions and page links', () => {
    expect(mentionSegments(body)).toEqual([
      { kind: 'text', text: 'Over to ' },
      { kind: 'user', id: ana, name: 'Ana' },
      { kind: 'text', text: ', see ' },
      { kind: 'item', id: page, name: 'Plan' },
      { kind: 'text', text: '.' },
    ]);
    expect(mentionSegments('plain')).toEqual([{ kind: 'text', text: 'plain' }]);
  });

  it('reads as @Name', () => {
    expect(plainComment(body)).toBe('Over to @Ana, see @Plan.');
  });

  it('writes tokens that cannot break', () => {
    expect(mentionToken('user', ana, 'Ana [x] (y)')).toBe(`@[Ana x y](user:${ana})`);
  });
});

describe('typing a mention', () => {
  it('finds the query before the caret', () => {
    expect(mentionQuery('Hi @an', 6)).toEqual({ start: 3, query: 'an' });
    expect(mentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQuery('mail@an', 7)).toBeNull();
    expect(mentionQuery('Hi @an x', 8)).toBeNull();
  });

  it('inserts the choice with a space and moves the caret after it', () => {
    expect(insertMention('Hi @an!', 3, 6, '@Ana Lopez')).toEqual({ text: 'Hi @Ana Lopez !', caret: 14 });
  });

  it('lists the members a long text mentions', () => {
    expect(mentionedMembers('Ask @ana maria and @Bo', { a: 'Ana', am: 'Ana Maria', b: 'Bo', c: 'Cy' })).toEqual(['am', 'b']);
  });
});
