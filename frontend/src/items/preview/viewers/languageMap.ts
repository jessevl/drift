/**
 * @file languageMap.ts
 * @description Which syntax language a file name gets in the code viewer and editors: a pure table from extension (or the bare name `Dockerfile`) to a language key, kept apart from the loaders so it can be tested and so no language code is imported until one is used.
 * Used by: codeTheme (`languageFor`), the unit tests.
 */

export type LanguageKey =
  | 'json' | 'js' | 'jsx' | 'ts' | 'tsx' | 'css' | 'sass' | 'html' | 'xml' | 'python' | 'markdown'
  | 'rust' | 'go' | 'java' | 'cpp' | 'csharp' | 'sql' | 'yaml' | 'php'
  | 'shell' | 'toml' | 'dockerfile' | 'ruby' | 'swift' | 'kotlin' | 'scala' | 'lua' | 'diff';

const BY_EXTENSION: Readonly<Record<string, LanguageKey>> = {
  json: 'json', jsonl: 'json', ndjson: 'json',
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', tsx: 'tsx',
  css: 'css', scss: 'sass', sass: 'sass',
  html: 'html', htm: 'html', xml: 'xml', svg: 'xml',
  py: 'python', md: 'markdown', markdown: 'markdown',
  rs: 'rust', go: 'go', java: 'java',
  c: 'cpp', h: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp', cs: 'csharp',
  sql: 'sql', yml: 'yaml', yaml: 'yaml', php: 'php',
  sh: 'shell', bash: 'shell', zsh: 'shell', toml: 'toml', dockerfile: 'dockerfile',
  rb: 'ruby', swift: 'swift', kt: 'kotlin', kts: 'kotlin', scala: 'scala', lua: 'lua', diff: 'diff', patch: 'diff',
};

/** The language of a file name, or null for plain text. A name without a dot is taken whole (`Dockerfile`). */
export function languageKeyFor(name: string): LanguageKey | null {
  return BY_EXTENSION[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? null;
}
