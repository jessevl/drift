/**
 * @file icons.test.tsx
 * @description Tests the icon kit: color steps (hex and `color-mix`), the glass drawings of every kind in both sizes, unique ids, the Drift line icons and their motion hooks, the app icon variants, and that styles/glyphs.css keeps the colors of KIND_ART.
 * Used by: Vitest.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { suiteMarkSvg } from '../../../frameer/src/icons/suiteMark';
import { DriftMark } from '@/app/DriftMark';
import { kindSvg } from '@frameer/icons/draw';
import { LineIcon } from '@frameer/icons/LineIcon';
import { KIND_ART, SECTION_ART, type KindKey } from '@frameer/icons/kinds';
import { lineLabel, lineMarkup, type LineName } from '@frameer/icons/line';
import { SectionPicture } from '@frameer/icons/SectionPicture';
import { glassIconOf } from './glassComponents';
import * as Icons from './lucide';
import { LivePhoto } from './LivePhotoIcon';

const { Plus, Search, Trash2, Star, Heart } = Icons;
import { mix, paint, paletteOf } from '@frameer/icons/palette';

const kinds = Object.keys(KIND_ART) as KindKey[];

describe('palette', () => {
  it('mixes hex colors in sRGB and keeps hex', () => {
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(mix('#102030', '#102030', 0.3)).toBe('#102030');
  });

  it('turns a CSS variable base into color-mix steps', () => {
    expect(mix('var(--glyph-fg)', '#FFFFFF', 0.2)).toBe('color-mix(in srgb, var(--glyph-fg) 80%, #FFFFFF 20%)');
    expect(paletteOf('var(--glyph-fg)').s3[0]).toContain('color-mix');
  });

  it('paints hex and references as attributes, anything else as a style', () => {
    expect(paint('fill', '#AABBCC')).toBe('fill="#AABBCC"');
    expect(paint('fill', 'url(#x)')).toBe('fill="url(#x)"');
    expect(paint('stop-color', 'color-mix(in srgb, red, blue)')).toBe('style="stop-color:color-mix(in srgb, red, blue)"');
  });
});

describe('glass drawings', () => {
  it.each(kinds)('draws %s large and small as one SVG with its own defs', (kind) => {
    for (const size of [null, 20]) {
      const svg = kindSvg(kind, KIND_ART[kind].hue, { size, prefix: 'p' });
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('id="p_shadow"');
      expect(svg.match(/<svg/g)?.length).toBe(1);
      expect(svg).not.toContain('undefined');
    }
  });

  it('uses the small drawing up to 32 px', () => {
    const base = KIND_ART.page.hue;
    expect(kindSvg('page', base, { size: 32 })).not.toBe(kindSvg('page', base, { size: 44 }));
    expect(kindSvg('page', base, { size: 20 })).toBe(kindSvg('page', base, { size: 32 }).replace('width="32" height="32"', 'width="20" height="20"'));
  });

  it('keeps sheets behind a section picture', () => {
    const plain = kindSvg('page', KIND_ART.page.hue);
    const stacked = kindSvg('page', KIND_ART.page.hue, { layout: 'straight' });
    expect(stacked.length).toBeGreaterThan(plain.length);
  });

  it('renders a section picture for every section', () => {
    for (const section of Object.keys(SECTION_ART) as (keyof typeof SECTION_ART)[]) {
      const { container } = render(<SectionPicture section={section} size={96} />);
      expect(container.querySelector('svg')).not.toBeNull();
    }
  });

  it('keeps the file family colors of glyphs.css in step with KIND_ART', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../styles/glyphs.css'), 'utf8');
    for (const [family, hue] of [...css.matchAll(/\.glyph-([a-z]+) \{ --glyph-fg: (#[0-9A-Fa-f]{6}); \}/g)].map((m) => [m[1], m[2]] as const)) {
      expect(KIND_ART[family as KindKey].hue.toLowerCase()).toBe(hue?.toLowerCase());
    }
  });
});

describe('Drift line icons', () => {
  const names: LineName[] = ['search', 'drive', 'photos', 'pages', 'tasks', 'whiteboards', 'bases', 'home', 'mydrive', 'recent', 'star', 'shared', 'activity', 'duplicates', 'trash', 'inbox', 'today', 'upcoming', 'alltasks', 'journal', 'timeline', 'heart', 'videos', 'places', 'memories', 'allboards', 'allbases', 'settings', 'sync'];

  it.each(names)('draws %s with currentColor lines and a surface-colored fill', (name) => {
    const { inner } = lineMarkup(name, 'x', 20);
    expect(inner).toContain('currentColor');
    expect(inner).toContain('--icon-bg');
  });

  const moreNames: LineName[] = ['list', 'visual', 'agenda', 'board', 'filter', 'sort', 'group', 'focus', 'more', 'quickview', 'copylink', 'download', 'moveto', 'rename', 'copy', 'tag', 'versions', 'archive', 'smartfolder', 'albums', 'cover', 'invite', 'select', 'hand', 'shapes', 'arrows', 'elbow', 'draw', 'text', 'eraser', 'open', 'opentab', 'cut', 'clipboard', 'copyto', 'offline', 'offlineoff', 'extract', 'palette', 'info', 'addpage', 'demote', 'clearsel', 'calendarrange', 'listtodo'];

  it.each(moreNames)('draws the icon %s in both line weights with its own spoken name', (name) => {
    for (const size of [20, 44]) {
      const { inner, fixed } = lineMarkup(name, 'x', size);
      expect(inner).toContain('currentColor');
      expect(inner).not.toContain('undefined');
      expect(inner).not.toContain('NaN');
      expect(fixed).toBe(false);
    }
    expect(lineLabel(name)).not.toBe('');
  });

  it('names every icon once, so no two share a spoken name or a drawing', () => {
    const all = [...names, ...moreNames];
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(moreNames.map((n) => lineLabel(n))).size).toBe(moreNames.length);
    expect(new Set(moreNames.map((n) => lineMarkup(n, 'x', 20).inner)).size).toBe(moreNames.length);
  });

  it('carries the parts the gestures move', () => {
    expect(lineMarkup('filter', 'x', 20).inner).toContain('class="fn"');
    expect(lineMarkup('quickview', 'x', 20).inner).toContain('class="eye"');
    expect(lineMarkup('rename', 'x', 20).inner).toContain('ul');
    expect(lineMarkup('arrows', 'x', 20).inner).toContain('dr');
  });

  it('keeps the create and sync icons coral', () => {
    expect(lineMarkup('new', 'x', 20).fixed).toBe(true);
    expect(lineMarkup('sync', 'x', 20).fixed).toBe(true);
    expect(lineMarkup('search', 'x', 20).fixed).toBe(false);
  });

  it('draws the create icon inverted for coral buttons: a white disc with a coral plus that turns like the original', () => {
    const on = lineMarkup('newon', 'x', 20);
    expect(on.fixed).toBe(true);
    expect(on.inner).toContain('<circle cx="12" cy="12" r="10" fill="#FFFFFF"/>');
    expect(on.inner).toContain('var(--coral-strong)');
    expect(on.inner).toContain('class="pl"');
    expect(on.inner).not.toBe(lineMarkup('new', 'x', 20).inner);
  });

  it('carries the parts that the motion kit moves', () => {
    expect(lineMarkup('trash', 'x', 20).inner).toContain('class="lid"');
    expect(lineMarkup('star', 'x', 20).inner).toContain('class="st"');
    expect(lineMarkup('home', 'x', 20).inner).toContain('class="door"');
  });

  it('draws a heavier line at 24 px and below', () => {
    expect(lineMarkup('search', 'x', 24).inner).toContain('stroke-width="1.7"');
    expect(lineMarkup('search', 'x', 44).inner).toContain('stroke-width="1.5"');
  });

  it('is decorative unless it is labelled, and unique per instance', () => {
    const { container } = render(
      <>
        <LineIcon name="home" />
        <LineIcon name="home" label />
      </>,
    );
    const svgs = container.querySelectorAll('svg');
    expect(svgs[0]).toHaveAttribute('aria-hidden', 'true');
    expect(svgs[1]).toHaveAttribute('aria-label', 'Home');
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('app icon', () => {
  it.each(['full', 'backdrop', 'maskable', 'paper', 'tile', 'mono', 'favicon'] as const)('draws the %s variant as a 512 px SVG with the three lines', (variant) => {
    const svg = suiteMarkSvg('drift', variant);
    expect(svg).toContain('viewBox="0 0 512 512"');
    expect(svg).toContain('M6 12h9');
    expect(svg).toContain('class="m1"');
  });

  it('fills the maskable variant to the edge', () => {
    expect(suiteMarkSvg('drift', 'maskable')).toContain('rx="0"');
    expect(suiteMarkSvg('drift', 'backdrop')).toContain('rx="116"');
  });
});

describe('glassIconOf', () => {
  it('gives one icon component per kind, distinct between kinds', () => {
    expect(glassIconOf('pdf')).toBe(glassIconOf('pdf'));
    expect(new Set(kinds.map((k) => glassIconOf(k))).size).toBe(kinds.length);
  });

  it('takes its size from the class, or 20 px', () => {
    const Icon = glassIconOf('page');
    const sized = render(<Icon className="h-4 w-4" />).container.querySelector('svg');
    expect(sized).not.toHaveAttribute('width');
    const plain = render(<Icon />).container.querySelector('svg');
    expect(plain).toHaveAttribute('width', '20');
  });
});

describe('the Lucide adapter', () => {
  it('draws a name the set has as the Drift icon, taking the class and the aria props', () => {
    const { container } = render(<Search className="h-4 w-4" aria-label="Find" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-line', 'search');
    expect(svg).toHaveAttribute('aria-label', 'Find');
    expect(svg).toHaveClass('h-4', 'w-4', 'gi-line', 'gi-inherit');
  });

  it('draws every other name as a Drift drawing too, whatever stroke is asked for', () => {
    const { container } = render(<Plus strokeWidth={3} className="h-5 w-5" aria-hidden="true" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveClass('gi-line', 'gi-inherit', 'h-5');
    expect(svg).toHaveAttribute('data-line', 'plus');
    expect(svg?.innerHTML).not.toContain('stroke-width="3"');
  });

  it('never falls back to Lucide geometry: every export is a line drawing', () => {
    const exports = Object.entries(Icons).filter((entry): entry is [string, Icons.LucideIcon] => /^[A-Z]/.test(entry[0]));
    expect(exports.length).toBeGreaterThan(200);
    const { container } = render(<>{exports.map(([name, Icon]) => <Icon key={name} className="h-4 w-4" />)}<LivePhoto /></>);
    const svgs = [...container.querySelectorAll('svg')];
    expect(svgs).toHaveLength(exports.length + 1);
    expect(svgs.filter((svg) => !svg.hasAttribute('data-line'))).toEqual([]);
    expect(container.querySelector('.lucide')).toBeNull();
  });

  it('draws a star or heart the caller fills as switched on, and an empty one as off', () => {
    const { container } = render(
      <>
        <Star className="h-4 w-4 fill-[var(--coral)] text-[var(--coral)]" />
        <Star className="h-4 w-4" />
        <Heart fill="currentColor" strokeWidth={0} />
        <Heart fill="none" />
      </>,
    );
    expect([...container.querySelectorAll('svg')].map((svg) => svg.getAttribute('data-on'))).toEqual(['true', null, 'true', null]);
    expect(container.querySelector('svg[data-line="heart"]')).not.toHaveAttribute('fill', 'currentColor');
  });

  it('is the icon of a destructive action too', () => {
    const { container } = render(<Trash2 />);
    expect(container.querySelector('[data-line="trash"] .lid')).not.toBeNull();
  });
});

describe('DriftMark', () => {
  it('draws the glass mark by default and the inverted mark for the rail', () => {
    const { container } = render(
      <>
        <DriftMark size={34} />
        <DriftMark size={38} variant="inverted" syncing />
      </>,
    );
    const marks = container.querySelectorAll('.drift-mark');
    expect(marks[0]?.innerHTML).toContain('url(#');
    expect(marks[0]?.innerHTML).toContain('filter=');
    expect(marks[1]?.innerHTML).not.toContain('filter=');
    expect(marks[0]).not.toHaveAttribute('data-syncing');
    expect(marks[1]).toHaveAttribute('data-syncing', 'true');
    expect(marks[1]?.querySelectorAll('.m1, .m2')).toHaveLength(3);
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
