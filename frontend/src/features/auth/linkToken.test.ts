/**
 * @file linkToken.test.ts
 * @description Tests reading the one-time token from the link in an account e-mail.
 */
import { describe, expect, it } from 'vitest';
import { readLinkToken } from './linkToken';

describe('readLinkToken', () => {
  it('reads ?token=', () => {
    expect(readLinkToken({ search: '?token=abc.def', hash: '' })).toBe('abc.def');
  });

  it('reads the last segment of the hash, as PocketBase\'s default links have it', () => {
    expect(readLinkToken({ search: '', hash: '#/verify-email/tok123' })).toBe('tok123');
  });

  it('prefers the query over the hash', () => {
    expect(readLinkToken({ search: '?token=q', hash: '#/x/h' })).toBe('q');
  });

  it('is null without a token', () => {
    expect(readLinkToken({ search: '', hash: '' })).toBeNull();
    expect(readLinkToken({ search: '?other=1', hash: '' })).toBeNull();
    expect(readLinkToken({ search: '', hash: '#top' })).toBeNull();
  });
});
