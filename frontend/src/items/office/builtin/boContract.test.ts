/**
 * @file boContract.test.ts
 * @description Keeps boContract.ts the one list of what Drift assumes about BetterOffice's markup: every BetterOffice test id
 * and class the office CSS files address is named in it, and no office source file outside it spells one inline. Whether
 * the editors still render them is e2e/office-contract.spec.ts's job.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CSS_HOOKS, DOCX_DOM, PPTX_DOM, XLSX_DOM } from './boContract';

const HERE = import.meta.dirname;
const SRC = path.resolve(HERE, '../../..');
const CSS_FILES = ['editorTheme.css', 'panes/PptxPane.css', 'panes/XlsxPane.css', 'tools/xlsxSheets.css'];

/** BetterOffice's test ids start with the format; its Word classes with these prefixes. */
const TEST_ID = /data-testid=\\?["']((?:docx|xlsx|pptx)-[\w-]+)\\?["']/g;
const CLASS = /\.((?:oox-|paged-editor|hf-)[\w-]*)/g;

const contractText = JSON.stringify([CSS_HOOKS, DOCX_DOM, XLSX_DOM, PPTX_DOM]);

function filesUnder(dir: string, match: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && match.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function all(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] ?? '');
}

/** Test ids Drift's own components set (`data-testid="…"` or a `testId` prop): selecting those is not a BetterOffice assumption. */
const driftIds = new Set(
  filesUnder(SRC, /\.tsx$/).flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return [...all(text, /data-testid="([\w-]+)"/g), ...all(text, /testId="([\w-]+)"/g)];
  }),
);

describe('boContract', () => {
  it('names every BetterOffice test id and class the office CSS addresses', () => {
    const missing = CSS_FILES.flatMap((file) => {
      const css = readFileSync(path.join(HERE, file), 'utf8');
      return [...all(css, TEST_ID).filter((id) => !driftIds.has(id)), ...all(css, CLASS)]
        .filter((hook) => !contractText.includes(hook))
        .map((hook) => `${file}: ${hook}`);
    });
    expect(missing, 'add these to CSS_HOOKS in boContract.ts').toEqual([]);
  });

  it('leaves no BetterOffice selector inline in the office code', () => {
    const inline = filesUnder(HERE, /\.tsx?$/)
      .filter((file) => !/\.test\.tsx?$/.test(file) && !file.endsWith('boContract.ts'))
      .flatMap((file) => {
        const code = readFileSync(file, 'utf8');
        return [...all(code, /\[data-testid=\\?["']((?:docx|xlsx|pptx)-[\w-]+)/g).filter((id) => !driftIds.has(id)), ...all(code, CLASS)].map(
          (hook) => `${path.relative(HERE, file)}: ${hook}`,
        );
      });
    expect(inline, 'use the constants in boContract.ts').toEqual([]);
  });
});
