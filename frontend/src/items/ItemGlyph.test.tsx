/**
 * @file ItemGlyph.test.tsx
 * @description Tests the glyph: its three sizes, the registry colors, the page folder's stacked variant, custom icons and colors, and the file families.
 * Used by: Vitest.
 */
import { render } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadLucideCatalogue } from '@frameer/lib/lucideCatalogue';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { ItemGlyph } from './ItemGlyph';

const glyph = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-glyph]') as HTMLElement;

describe('ItemGlyph', () => {
  // A custom icon is drawn from Lucide's catalogue, which loads on demand: load it first so the drawing is there on the first render.
  beforeAll(() => loadLucideCatalogue());

  it.each([
    ['sm', '20px'],
    ['md', '28px'],
    ['lg', '44px'],
  ] as const)('is %s: %s square', (size, px) => {
    const { container } = render(<ItemGlyph item={{ type: 'folder' }} size={size} />);
    expect(glyph(container)).toHaveStyle({ width: px, height: px });
  });

  it('defaults to the 28 px glyph with no tile behind it', () => {
    const { container } = render(<ItemGlyph item={{ type: 'page' }} />);
    expect(glyph(container)).toHaveStyle({ width: '28px' });
    expect(glyph(container).style.borderRadius).toBe('');
    expect(glyph(container).style.getPropertyValue('--glyph-bg')).toBe('');
  });

  it('takes the colors of folders and native items from the registry', () => {
    const { container } = render(<ItemGlyph item={{ type: 'tasks' }} />);
    const style = glyph(container).style;
    expect(style.getPropertyValue('--glyph-fg')).toBe('#13955A');
  });

  it('draws a page folder as a folder with a page peeking out, in the page color', () => {
    const { container } = render(<ItemGlyph item={{ type: 'folder', index: 'idx' }} />);
    expect(glyph(container)).toHaveAttribute('data-glyph', 'page-folder');
    expect(glyph(container).style.getPropertyValue('--glyph-fg')).toBe('#64748B');
  });

  it('draws a plain folder without the page', () => {
    const { container } = render(<ItemGlyph item={{ type: 'folder', index: '' }} />);
    expect(glyph(container)).toHaveAttribute('data-glyph', 'folder');
  });

  it.each([
    ['report.pdf', 'pdf'],
    ['photo.jpg', 'image'],
    ['clip.mp4', 'video'],
    ['notes.docx', 'document'],
    ['pack.zip', 'archive'],
    ['deck.pptx', 'slides'],
    ['main.go', 'code'],
    ['song.mp3', 'audio'],
    ['mystery', 'other'],
  ])('gives the file %s the %s family', (name, family) => {
    const { container } = render(<ItemGlyph item={{ type: 'file', name }} />);
    expect(glyph(container)).toHaveAttribute('data-glyph', family);
    expect(glyph(container)).toHaveClass(`glyph-${family}`);
  });

  it('shows an emoji icon as text and a Lucide icon by name', () => {
    const emoji = render(<ItemGlyph item={{ type: 'page', icon: '🚀' }} />);
    expect(glyph(emoji.container)).toHaveTextContent('🚀');
    const named = render(<ItemGlyph item={{ type: 'page', icon: 'Rocket' }} />);
    expect(glyph(named.container).querySelector('svg')).not.toBeNull();
  });

  it('colors a glyph with a custom color', () => {
    const { container } = render(<ItemGlyph item={{ type: 'folder', color: '#3b82f6' }} />);
    const style = glyph(container).style;
    expect(style.getPropertyValue('--glyph-fg')).toBe('var(--hue-blue-stroke)');
  });

  it('is hidden from assistive technology: the name carries the meaning', () => {
    const { container } = render(<ItemGlyph item={{ type: 'page' }} />);
    expect(glyph(container)).toHaveAttribute('aria-hidden', 'true');
  });

  it('tints the glyph with the custom color and puts the custom icon on the card', () => {
    const { container } = render(<ItemGlyph item={{ type: 'page', icon: '🚀', color: '#3b82f6' }} />);
    expect(container.textContent).toContain('🚀');
    expect(glyph(container).style.getPropertyValue('--glyph-fg')).toBe('var(--hue-blue-stroke)');
    for (const type of ['folder', 'tasks', 'whiteboard'] as const) {
      const { container: c } = render(<ItemGlyph item={{ type, color: '#3b82f6' }} />);
      expect(glyph(c).style.getPropertyValue('--glyph-fg')).toBe('var(--hue-blue-stroke)');
    }
  });

  it('ignores a color stored on an uploaded file', () => {
    const { container } = render(<ItemGlyph item={{ type: 'file', name: 'a.pdf', color: '#3b82f6' }} />);
    expect(glyph(container).style.getPropertyValue('--glyph-fg')).toBe('');
  });

  it('uses a vivid blue for a page by default, not coral', () => {
    const { container } = render(<ItemGlyph item={{ type: 'page' }} />);
    expect(glyph(container).style.getPropertyValue('--glyph-fg')).toBe('#64748B');
  });

  it('draws a custom Lucide icon on the card, at any size', () => {
    const { container } = render(<ItemGlyph item={{ type: 'folder', icon: 'Rocket', color: 'teal' }} />);
    expect(container.querySelectorAll('svg svg').length).toBe(1);
    expect(glyph(container).style.getPropertyValue('--glyph-fg')).toBe('var(--hue-teal-stroke)');
    const small = render(<ItemGlyph item={{ type: 'page', icon: 'Rocket' }} size="sm" />);
    expect(small.container.querySelectorAll('svg svg').length).toBe(1);
  });

  it('draws an emoji icon as text on the card, and nothing for an unknown Lucide name', () => {
    const emoji = render(<ItemGlyph item={{ type: 'whiteboard', icon: '🎨' }} />);
    expect(emoji.container.querySelector('text')?.textContent).toBe('🎨');
    const unknown = render(<ItemGlyph item={{ type: 'tasks', icon: 'NoSuchIcon' }} />);
    expect(unknown.container.querySelector('svg svg, text')).toBeNull();
  });

  it('keeps a plain file on its family drawing, whatever icon is stored', () => {
    const file = render(<ItemGlyph item={{ type: 'file', name: 'a.pdf', mime: 'application/pdf', icon: 'Rocket' }} />);
    expect(file.container.querySelector('svg svg')).toBeNull();
  });

  it('draws every kind as a glass card with a shadow and a glass front', () => {
    const kinds: [string, string][] = [
      ['folder', 'folder'], ['page', 'page'], ['tasks', 'tasks'], ['whiteboard', 'whiteboard'], ['base', 'base'], ['smart', 'smart'], ['album', 'album'],
      ['a.pdf', 'pdf'], ['a.docx', 'document'], ['a.xlsx', 'sheet'], ['a.pptx', 'slides'], ['a.txt', 'text'], ['a.png', 'image'], ['a.mp4', 'video'],
      ['a.mp3', 'audio'], ['a.zip', 'archive'], ['a.go', 'code'], ['a.epub', 'ebook'], ['a.iso', 'disk'], ['a.exe', 'executable'], ['a.url', 'shortcut'], ['a', 'other'],
    ];
    const types = ['folder', 'page', 'tasks', 'whiteboard', 'base', 'smart', 'album'];
    for (const [name, kind] of kinds) {
      const type = types.includes(name) ? name : 'file';
      const { container } = render(<ItemGlyph item={{ type: type as 'file', name }} size="sm" />);
      expect(glyph(container)).toHaveAttribute('data-glyph', kind);
      expect(container.querySelector('filter')).not.toBeNull();
      expect(container.querySelector('clipPath path')?.getAttribute('d')).toBeTruthy();
    }
  });

  it('gives every instance its own gradient ids', () => {
    const { container } = render(
      <>
        <ItemGlyph item={{ type: 'page' }} />
        <ItemGlyph item={{ type: 'page' }} />
      </>,
    );
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('draws a folder with a pocket that tips open, and a page folder with papers in it', () => {
    const plain = render(<ItemGlyph item={{ type: 'folder' }} size="lg" />);
    expect(plain.container.querySelector('.gi-pocket')).not.toBeNull();
    const stacked = render(<ItemGlyph item={{ type: 'folder', index: 'idx' }} size="lg" />);
    expect(stacked.container.querySelectorAll('rect').length).toBeGreaterThan(plain.container.querySelectorAll('rect').length);
  });

  it("shows a page folder with its index page's icon and color", () => {
    useItemsStore.getState().reset();
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'idx', type: 'page', name: 'Budget.dpage', icon: 'Wallet', color: 'purple' })]);
    const { container } = render(<ItemGlyph item={{ type: 'folder', name: 'Budget', index: 'idx' }} />);
    expect(container.querySelectorAll('svg svg').length).toBe(1);
    expect(glyph(container).style.getPropertyValue('--glyph-fg')).toBe('var(--hue-purple-stroke)');
    useItemsStore.getState().reset();
  });
});
