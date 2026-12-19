/**
 * @file pathLabel.test.ts
 * @description Tests the path names shown in the preview pane.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { pathLabel } from './pathLabel';

describe('pathLabel', () => {
  it('names the known ancestors under Drive and skips unknown ones', () => {
    const names: Record<string, string> = { a: 'Pages', b: 'Kitchen' };
    expect(pathLabel('/a/x/b/', (id) => names[id])).toBe('Drive / Pages / Kitchen');
    expect(pathLabel('/', () => undefined)).toBe('Drive');
  });
});
