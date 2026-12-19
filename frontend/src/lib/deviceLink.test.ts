/**
 * @file deviceLink.test.ts
 * @description The phone link: exact addresses, encoding of the server, and the challenge shape.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { LINK_CANCELLED, LINK_RETURN, isChallenge, linkUrl } from './deviceLink';

describe('linkUrl', () => {
  it('carries the encoded server and the code', () => {
    expect(linkUrl('https://drift.example.net', 'abc_DEF-123')).toBe('drift://link?server=https%3A%2F%2Fdrift.example.net&code=abc_DEF-123');
    expect(linkUrl('http://192.168.1.50:8090', 'x')).toBe('drift://link?server=http%3A%2F%2F192.168.1.50%3A8090&code=x');
  });

  it('keeps the fixed return address and the cancel answer', () => {
    expect(LINK_RETURN).toBe('drift://link');
    expect(LINK_CANCELLED).toBe('drift://link?error=cancelled');
  });
});

describe('isChallenge', () => {
  it('accepts 43 base64url characters and nothing else', () => {
    expect(isChallenge('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(true);
    expect(isChallenge('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-c')).toBe(false);
    expect(isChallenge('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM=')).toBe(false);
    expect(isChallenge('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw+cM')).toBe(false);
    expect(isChallenge('')).toBe(false);
  });
});
