/**
 * @file useInfoNameContext.test.ts
 * @description The Info pane shows `.dpage` only in Drive's file views.
 */
import { describe, expect, it } from 'vitest';
import { nameContextOf } from './useInfoNameContext';

describe('nameContextOf', () => {
  it('shows extensions in Drive only', () => {
    expect(nameContextOf('/drive')).toBe('drive');
    expect(nameContextOf('/drive/abc')).toBe('drive');
    expect(nameContextOf('/pages')).toBe('app');
    expect(nameContextOf('/i/abcdefghij12345')).toBe('app');
    expect(nameContextOf('/tasks/inbox')).toBe('app');
  });
  it('treats Photos as an app view', () => {
    expect(nameContextOf('/drive/photos')).toBe('app');
    expect(nameContextOf('/drive/photos/albums')).toBe('app');
  });
});
