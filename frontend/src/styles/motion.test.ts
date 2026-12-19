/**
 * @file motion.test.ts
 * @description Checks the motion kit: five duration tokens between 80 and 600 ms, the spring, and a reduced-motion block that switches animations off.
 * Used by: Vitest.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../../frameer/src/styles/motion.css'), 'utf8');

describe('motion.css', () => {
  it('defines the five durations', () => {
    const expected: Record<string, number> = { instant: 80, quick: 120, base: 200, gentle: 320, drift: 600 };
    for (const [name, ms] of Object.entries(expected)) {
      expect(css).toContain(`--dur-${name}: ${ms}ms;`);
    }
  });

  it('tips a folder pocket for the hovered tile only, never for the row of tiles', () => {
    expect(css).toMatch(/\[role='row'\]:not\(\[data-tile-row\]\)[^{]*\[data-tile\][^{]*\.gi-pocket/);
  });

  it('defines the spring and the two easings', () => {
    expect(css).toContain('--spring: cubic-bezier(0.2, 0.9, 0.25, 1.15);');
    expect(css).toContain('--ease-out:');
    expect(css).toContain('--ease-in-out:');
  });

  it('turns animations off and shortens transitions for reduced motion', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('animation: none !important');
    expect(reduced).toContain('transition-duration: 1ms !important');
  });

  it('only loops the ambient motions', () => {
    const looping = [...css.matchAll(/\[data-motion='(\w+)'\][^{]*\{[^}]*infinite/g)].map((m) => m[1]);
    expect(new Set(looping)).toEqual(new Set(['sync', 'upload']));
  });
});
