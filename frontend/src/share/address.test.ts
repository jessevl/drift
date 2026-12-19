/**
 * @file address.test.ts
 * @description Tests how the public bundle reads an address: share, request and form links with their tokens, and nothing else.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { parseAddress } from './address';

describe('parseAddress', () => {
  it('reads the kind and the token', () => {
    expect(parseAddress('/s/abc_DEF-123')).toEqual({ kind: 's', token: 'abc_DEF-123' });
    expect(parseAddress('/r/abc/')).toEqual({ kind: 'r', token: 'abc' });
    expect(parseAddress('/f/abc')).toEqual({ kind: 'f', token: 'abc' });
  });

  it('rejects anything else', () => {
    for (const path of ['/', '/s', '/s/', '/x/abc', '/s/abc/def', '/s/a b', '/drive']) expect(parseAddress(path)).toBeNull();
  });
});
