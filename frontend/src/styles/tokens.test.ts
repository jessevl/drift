/**
 * @file tokens.test.ts
 * @description Checks that Frameer's tokens.css defines every Drift design token in both themes with the values of docs/design/README.md, that text on coral buttons is readable, and that the focus ring stands out (3:1) on every surface a focused control sits on.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../../frameer/src/styles/tokens.css'), 'utf8');

/** The declarations of the first rule with this selector. */
function block(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`No ${selector} rule in tokens.css`);
  const end = css.indexOf('\n}', start);
  const declarations = new Map<string, string>();
  for (const line of css.slice(start, end).split('\n')) {
    const match = /^\s*(--[\w-]+):\s*([^;]+);/.exec(line);
    if (match?.[1] && match[2]) declarations.set(match[1], match[2].trim());
  }
  return declarations;
}

const light = block(':root');
const dark = block('.dark');

/** docs/design/README.md "Tokens": light and dark values. */
const TOKENS: Record<string, [light: string, dark: string]> = {
  '--canvas': ['#F5F4F1', '#0F0E0E'],
  '--paper': ['#FFFFFF', '#171515'],
  '--paper-2': ['#FAF9F7', '#1D1A1A'],
  '--paper-3': ['#F1EFEB', '#252221'],
  '--ink': ['#1C1B1A', '#F2EEE9'],
  '--ink-2': ['#6F6A64', '#ADA69E'],
  '--ink-3': ['#9C968E', '#7A746D'],
  '--line': ['#ECE8E2', '#272423'],
  '--line-2': ['#E0DBD3', '#34302F'],
  '--hover': ['#F6F4F0', '#1F1C1C'],
  '--active': ['#EEECE6', '#2C2828'],
  '--coral': ['#E8705F', '#EC7663'],
  '--coral-strong': ['#C24F3B', '#D9604C'],
  '--coral-ink': ['#B84733', '#F39A8A'],
  '--coral-soft': ['rgba(232, 112, 95, 0.08)', 'rgba(236, 118, 99, 0.13)'],
  '--coral-line': ['#F2B6AC', 'rgba(236, 118, 99, 0.42)'],
  '--focus-ring': ['#CF5C49', '#EC7663'],
};

/** The shadows (docs/design/README.md "Tokens"); dark mode has its own. */
const SHADOWS = ['--shadow-card', '--shadow-pill', '--shadow-float', '--shadow-fab'];

const RADII: Record<string, string> = {
  '--radius-card': '24px',
  '--radius-list': '18px',
  '--radius-thumb': '13px',
  '--radius-glyph': '9px',
  '--radius-tree': '10px',
  '--radius-tab': '12px',
  '--radius-track': '16px',
};

describe('Drift tokens', () => {
  it.each(Object.entries(TOKENS))('%s has the documented light and dark values', (name, [lightValue, darkValue]) => {
    expect(light.get(name)).toBe(lightValue);
    expect(dark.get(name)).toBe(darkValue);
  });

  it('defines every color token in both themes', () => {
    for (const name of Object.keys(TOKENS)) {
      expect(light.has(name), `${name} in :root`).toBe(true);
      expect(dark.has(name), `${name} in .dark`).toBe(true);
    }
  });

  it.each(SHADOWS)('%s is defined in both themes', (name) => {
    expect(light.get(name), `${name} in :root`).toBeTruthy();
    expect(dark.get(name), `${name} in .dark`).toBeTruthy();
  });

  it.each(Object.entries(RADII))('%s is %s', (name, value) => {
    expect(light.get(name)).toBe(value);
  });

  it('puts the Geist font stack in the theme', () => {
    expect(css).toMatch(/--font-sans:\s*'Geist Variable'/);
    expect(css).toMatch(/--font-mono:\s*'Geist Mono Variable'/);
  });

  it('keeps the semantic names Frameer components use as aliases of the Drift tokens', () => {
    const aliases: Record<string, string> = {
      '--color-surface-app': 'var(--canvas)',
      '--color-surface-primary': 'var(--paper)',
      '--color-text-primary': 'var(--ink)',
      '--color-text-secondary': 'var(--ink-2)',
      '--color-border-default': 'var(--line-2)',
      '--color-accent-primary': 'var(--coral)',
      '--color-nav-item-bg-active': 'var(--coral-soft)',
      '--color-nav-item-border-active': 'var(--coral-line)',
    };
    for (const [name, value] of Object.entries(aliases)) {
      expect(css, name).toContain(`${name}: ${value};`);
    }
  });

  it('no longer carries the old theme variants', () => {
    expect(css).not.toMatch(/\.theme-(cool|eink)/);
    expect(css).not.toMatch(/\.accent-(coral|honey|blue|green|red|purple|pink|teal|stone)/);
  });
});

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** An `rgba(r, g, b, a)` token laid over a hex ground, as hex. */
function over(rgba: string, ground: string): string {
  const [r = 0, g = 0, b = 0, a = 1] = (rgba.match(/[\d.]+/g) ?? []).map(Number);
  const base = [1, 3, 5].map((i) => Number.parseInt(ground.slice(i, i + 2), 16));
  return `#${[r, g, b].map((c, i) => Math.round(a * c + (1 - a) * (base[i] ?? 0)).toString(16).padStart(2, '0')).join('')}`;
}

describe('text contrast (4.5:1)', () => {
  const pairs = (theme: 0 | 1, buttonText: string): Record<string, [string | undefined, string | undefined]> => ({
    'ink on paper': [TOKENS['--ink']?.[theme], TOKENS['--paper']?.[theme]],
    'ink-2 on paper': [TOKENS['--ink-2']?.[theme], TOKENS['--paper']?.[theme]],
    'ink-2 on canvas': [TOKENS['--ink-2']?.[theme], TOKENS['--canvas']?.[theme]],
    'coral-ink on paper': [TOKENS['--coral-ink']?.[theme], TOKENS['--paper']?.[theme]],
    // The rail's workspace tile (AccountMenu): its letter on coral-soft laid over the paper.
    'coral-ink on coral-soft over paper': [TOKENS['--coral-ink']?.[theme], over(TOKENS['--coral-soft']?.[theme] ?? '', TOKENS['--paper']?.[theme] ?? '')],
    'button text on coral-strong': [buttonText, TOKENS['--coral-strong']?.[theme]],
  });

  it.each([
    ['light', 0, '#FFFFFF'],
    ['dark', 1, '#171515'], // --color-button-primary-text is var(--paper) in dark mode
  ] as const)('is met in the %s theme', (_name, theme, buttonText) => {
    for (const [label, [foreground, background]] of Object.entries(pairs(theme, buttonText))) {
      expect(foreground && background ? contrast(foreground, background) : 0, label).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('uses the dark paper color for primary button text in dark mode', () => {
    expect(css).toContain('--color-button-primary-text: var(--paper);');
  });
});

describe('focus ring contrast (3:1, WCAG 1.4.11 and 2.4.11)', () => {
  // Every surface a focused control sits on: the cards, the canvas, the sidebar and table headers, the segment track, a hovered row and the active tool.
  const grounds = ['--paper', '--canvas', '--paper-2', '--paper-3', '--hover', '--active'];
  it.each([
    ['light', 0],
    ['dark', 1],
  ] as const)('is met in the %s theme', (_name, theme) => {
    const ring = TOKENS['--focus-ring']?.[theme] ?? '';
    for (const ground of grounds) {
      const background = TOKENS[ground]?.[theme] ?? '';
      expect(contrast(ring, background), `--focus-ring on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('is what every focus style uses: no focus style is drawn in the soft --coral-line or the light --coral', () => {
    const sources = (dir: string): string[] =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file))
        .map((file) => join(dir, file));
    const soft = /focus[\w-]*:[\w-]+-\[var\(--coral(-line)?\)\]|:focus(-visible|-within)?\s*\{[^}]*var\(--coral(-line)?\)/;
    const found = [...sources(resolve(import.meta.dirname, '..')), ...sources(resolve(import.meta.dirname, '../../frameer/src'))].filter((file) => soft.test(readFileSync(file, 'utf8')));
    expect(found).toEqual([]);
  });

  it('is coral, not the soft ring, in the focus aliases', () => {
    expect(css).toContain('--color-border-focus: var(--focus-ring);');
    expect(css).toContain('--color-input-border-focus: var(--focus-ring);');
  });
});
