/**
 * @file lucideDeepImports.ts
 * @description The build step that keeps the Lucide catalogue out of the entry chunk. Frameer loads icons drawn by a runtime name through one dynamic `import('lucide-react')` (frameer lib/lucideCatalogue.ts). A module that is imported dynamically as a namespace and statically by name is one module, so every icon it re-exports would end up in the static chunk. This plugin rewrites each static `import { Star } from 'lucide-react'` into the icon's own file (`lucide-react/dist/esm/icons/star.mjs`), so the static code never touches the barrel and the barrel with its ~1,900 icons stays in the lazy chunk. Dynamic imports and type imports are left alone.
 * Used by: vite.config.ts (production build only; the dev server and Vitest use the barrel, where chunking does not matter). The rewrite is tested in lucideDeepImports.test.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Every exported icon name (aliases included) mapped to the icon file the barrel re-exports it from. */
export function parseIconFiles(barrel: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const match of barrel.matchAll(/export\s*\{([^}]*)\}\s*from\s*'\.\/(icons\/[^']+\.mjs)'/g)) {
    for (const name of (match[1] ?? '').matchAll(/default as ([A-Za-z0-9_$]+)/g)) {
      if (name[1]) files.set(name[1], match[2] ?? '');
    }
  }
  return files;
}

const STATIC_IMPORT = /import\s*\{([^}]*)\}\s*from\s*(['"])lucide-react\2\s*;?/g;

/** The code with its static named imports from `lucide-react` pointed at the icon files, or null when nothing changed. */
export function deepenLucideImports(code: string, iconFiles: ReadonlyMap<string, string>): string | null {
  let changed = false;
  const out = code.replace(STATIC_IMPORT, (whole: string, list: string) => {
    const deep: string[] = [];
    const rest: string[] = [];
    for (const raw of list.split(',')) {
      const spec = raw.trim();
      if (!spec) continue;
      const match = /^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/.exec(spec);
      const file = match?.[1] ? iconFiles.get(match[1]) : undefined;
      if (match?.[1] && file) deep.push(`import ${match[2] ?? match[1]} from 'lucide-react/dist/esm/${file}';`);
      else rest.push(spec);
    }
    if (deep.length === 0) return whole;
    changed = true;
    return [...deep, ...(rest.length > 0 ? [`import { ${rest.join(', ')} } from 'lucide-react';`] : [])].join('\n');
  });
  return changed ? out : null;
}

/** Production builds only: rewrites the app's and Frameer's static Lucide imports. */
export function lucideDeepImports(): Plugin {
  let iconFiles: Map<string, string> | null = null;
  const files = (root: string) => {
    iconFiles ??= parseIconFiles(fs.readFileSync(path.join(root, 'node_modules/lucide-react/dist/esm/lucide-react.mjs'), 'utf8'));
    return iconFiles;
  };
  let root = process.cwd();
  return {
    name: 'drift-lucide-deep-imports',
    apply: 'build',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    transform(code, id) {
      if (id.includes('node_modules') || !/\.(tsx?|jsx?)$/.test(id.split('?')[0] ?? '') || !code.includes('lucide-react')) return null;
      const next = deepenLucideImports(code, files(root));
      return next === null ? null : { code: next, map: null };
    },
  };
}
