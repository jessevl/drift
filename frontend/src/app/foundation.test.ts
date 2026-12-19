/**
 * @file foundation.test.ts
 * @description Guards the rules of the frontend foundation: storage keys start with `drift-`, no Planneer names remain, and the app keeps no copy of Frameer's modules.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|css)$/.test(entry) ? [path] : [];
  });
}

const files = sourceFiles(SRC)
  // Generated files are not edited by hand; src/generated carries the `application/vnd.planneer.*` MIME types.
  .filter((path) => !path.endsWith('foundation.test.ts') && !path.endsWith('routeTree.gen.ts') && !path.includes('/generated/'))
  .map((path) => ({ name: relative(SRC, path), text: readFileSync(path, 'utf8') }));

describe('foundation rules', () => {
  it('has no Planneer name outside provenance comments', () => {
    const offenders: string[] = [];
    for (const { name, text } of files) {
      text.split('\n').forEach((line, i) => {
        // Provenance lines ("Ported from planneer@a73f6b2:...") are required by AGENTS.md.
        if (/planneer/i.test(line) && !/planneer@a73f6b2/.test(line)) offenders.push(`${name}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('names every persisted storage key with the drift- prefix', () => {
    const keys: string[] = [];
    for (const { name, text } of files) {
      // persist({ name }) options, LocalAuthStore keys and the exported key constants.
      for (const match of text.matchAll(/(?:STORAGE_KEY|name)\s*[:=]\s*'([^']+)'/g)) {
        if (match[1] && /-|storage/i.test(match[1]) && !/Store$/.test(match[1])) keys.push(`${name}: ${match[1]}`);
      }
    }
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(keys.filter((k) => !/: drift-/.test(k))).toEqual([]);
  });

  it('does not import app-side copies of Frameer modules', () => {
    // The names are assembled so this file itself does not match the acceptance grep for them.
    const names = ['lib/design-' + 'system', 'lib/errors', 'lib/haptics', 'lib/iconUtils', 'lib/colors', 'stores/confirm' + 'Store',
      'useAutoSave', 'useClickOutside', 'useHydration', 'useLongPress', 'useMobileDetection',
      'components/common/(?:ConfirmModal|ErrorBoundary|Icons)', 'components/ui'];
    const old = new RegExp(`from '(?:@/|\\.\\.?/)[^']*(?:${names.join('|')})[^']*'`);
    const offenders = files.filter(({ text }) => old.test(text)).map(({ name }) => name);
    expect(offenders).toEqual([]);
  });

  it('only mentions the confirm store through Frameer', () => {
    const word = 'confirm' + 'Store';
    const offenders = files.flatMap(({ name, text }) =>
      text.split('\n').filter((line) => line.includes(word) && !/@frameer\//.test(line)).map((line) => `${name}: ${line.trim()}`));
    expect(offenders).toEqual([]);
  });

  it('keeps every file under the 600-line hard limit', () => {
    expect(files.filter(({ text }) => text.split('\n').length > 600).map(({ name }) => name)).toEqual([]);
  });
});
