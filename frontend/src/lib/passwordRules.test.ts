/**
 * @file passwordRules.test.ts
 * @description Tests the password rule: 8 characters minimum, 71 bytes maximum, multibyte characters counted by their bytes.
 */
import { describe, expect, it } from 'vitest';
import { passwordProblem } from './passwordRules';

describe('passwordProblem', () => {
  it('accepts 8 characters and 71 bytes', () => {
    expect(passwordProblem('12345678')).toBeNull();
    expect(passwordProblem('a'.repeat(71))).toBeNull();
  });
  it('refuses fewer than 8 characters', () => {
    expect(passwordProblem('1234567')).toMatch(/at least 8 characters/);
  });
  it('refuses 72 bytes, also when they are 36 two-byte characters', () => {
    expect(passwordProblem('a'.repeat(72))).toMatch(/71 bytes/);
    expect(passwordProblem('é'.repeat(36))).toMatch(/71 bytes/);
    expect(passwordProblem('é'.repeat(35))).toBeNull();
  });
});
