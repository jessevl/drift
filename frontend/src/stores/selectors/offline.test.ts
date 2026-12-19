/**
 * @file offline.test.ts
 * @description Tests the offline coverage selectors.
 */
import { describe, expect, it } from 'vitest';
import { isAvailableOffline, isMarkedOffline } from './offline';

describe('isAvailableOffline', () => {
  const marks = { trip: { id: 'trip' }, lone: { id: 'lone' } };

  it('covers a marked item and everything below a marked folder', () => {
    expect(isAvailableOffline(marks, { id: 'lone', path: '/' })).toBe(true);
    expect(isAvailableOffline(marks, { id: 'doc', path: '/a/trip/b/' })).toBe(true);
    expect(isAvailableOffline(marks, { id: 'trip', path: '/' })).toBe(true);
  });

  it('does not cover siblings or other folders', () => {
    expect(isAvailableOffline(marks, { id: 'doc', path: '/a/b/' })).toBe(false);
    expect(isAvailableOffline(marks, { id: 'doc', path: '/' })).toBe(false);
    expect(isAvailableOffline({}, { id: 'trip', path: '/' })).toBe(false);
  });

  it('tells a mark from inherited coverage', () => {
    expect(isMarkedOffline(marks, 'trip')).toBe(true);
    expect(isMarkedOffline(marks, 'doc')).toBe(false);
  });
});
