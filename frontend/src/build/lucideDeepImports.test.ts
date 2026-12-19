/**
 * @file lucideDeepImports.test.ts
 * @description Tests the Lucide import rewrite: names and aliases become per-icon imports, types and unknown names stay on the barrel, dynamic imports and unrelated code are untouched, and the real barrel of the installed lucide-react maps its icons.
 * Used by: Vitest.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { deepenLucideImports, parseIconFiles } from './lucideDeepImports';

const FILES = new Map([
  ['Star', 'icons/star.mjs'],
  ['AlertTriangle', 'icons/triangle-alert.mjs'],
]);

describe('deepenLucideImports', () => {
  it('points named and aliased icons at their own files', () => {
    const out = deepenLucideImports("import { Star, AlertTriangle as Warn } from 'lucide-react';\nconst a = 1;", FILES);
    expect(out).toBe("import Star from 'lucide-react/dist/esm/icons/star.mjs';\nimport Warn from 'lucide-react/dist/esm/icons/triangle-alert.mjs';\nconst a = 1;");
  });

  it('keeps types and names that are not icons on the barrel', () => {
    const out = deepenLucideImports("import {\n  Star,\n  type LucideIcon,\n  createLucideIcon,\n} from 'lucide-react';", FILES);
    expect(out).toBe("import Star from 'lucide-react/dist/esm/icons/star.mjs';\nimport { type LucideIcon, createLucideIcon } from 'lucide-react';");
  });

  it('leaves dynamic imports, type-only imports and other code alone', () => {
    expect(deepenLucideImports("const m = import('lucide-react');", FILES)).toBeNull();
    expect(deepenLucideImports("import type { LucideIcon } from 'lucide-react';", FILES)).toBeNull();
    expect(deepenLucideImports("import { Star } from 'other';", FILES)).toBeNull();
  });
});

describe('parseIconFiles', () => {
  it('maps every alias of an icon to its file in the installed lucide-react', () => {
    const barrel = fs.readFileSync(path.resolve(import.meta.dirname, '../../node_modules/lucide-react/dist/esm/lucide-react.mjs'), 'utf8');
    const files = parseIconFiles(barrel);
    expect(files.size).toBeGreaterThan(1500);
    expect(files.get('AlertTriangle')).toBe(files.get('TriangleAlert'));
    expect(files.get('Star')).toBe('icons/star.mjs');
  });
});
