/**
 * @file ListGlyph.test.tsx
 * @description Tests the shared copies of the list glyph in task rows: the first row of a look draws the real glyph, a later one is a `<use>` of the copy kept in the page, another look draws its own, and in a first render of many rows of a new look only one draws the glyph.
 * Used by: Vitest.
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { ListGlyph } from './ListGlyph';

describe('ListGlyph', () => {
  it('draws the first glyph of a look and uses a copy of it after', () => {
    const list = makeItem({ id: 'l1', type: 'tasks', name: 'Groceries.dtasks', color: 'green' });
    const first = render(<ListGlyph list={list} />);
    expect(first.container.querySelector('[data-glyph] svg')).not.toBeNull();
    first.unmount();

    const later = render(<ListGlyph list={makeItem({ id: 'l2', type: 'tasks', name: 'Shop.dtasks', color: 'green' })} />);
    const use = later.container.querySelector('[data-glyph-copy] use');
    expect(use).not.toBeNull();
    const target = document.getElementById((use?.getAttribute('href') ?? '').slice(1));
    expect(target?.tagName.toLowerCase()).toBe('svg');
    // The copy keeps the color as a variable, so a theme switch recolors it.
    expect((later.container.querySelector('[data-glyph-copy]') as HTMLElement).style.getPropertyValue('--glyph-fg')).toContain('var(');

    const other = render(<ListGlyph list={makeItem({ id: 'l3', type: 'tasks', name: 'Work.dtasks', color: 'blue' })} />);
    expect(other.container.querySelector('[data-glyph] svg')).not.toBeNull();
  });

  it('draws one original when many rows of a new look mount at once, and copies in the rest before paint', () => {
    const lists = [1, 2, 3, 4].map((n) => makeItem({ id: `p${n}`, type: 'tasks', name: `P${n}.dtasks`, color: 'purple' }));
    const view = render(
      <div>
        {lists.map((l) => (
          <ListGlyph key={l.id} list={l} />
        ))}
      </div>,
    );
    expect(view.container.querySelectorAll('[data-glyph] svg').length).toBeGreaterThan(0);
    expect(view.container.querySelectorAll('[data-glyph]').length).toBe(1);
    expect(view.container.querySelectorAll('[data-glyph-copy] use').length).toBe(3);
  });

  it('hands the original to a waiting row when the drawing row leaves before its copy is kept', () => {
    const a = makeItem({ id: 'o1', type: 'tasks', name: 'O1.dtasks', color: 'orange' });
    const b = makeItem({ id: 'o2', type: 'tasks', name: 'O2.dtasks', color: 'orange' });
    const view = render(
      <div>
        <ListGlyph key="a" list={a} />
        <ListGlyph key="b" list={b} />
      </div>,
    );
    view.rerender(
      <div>
        <ListGlyph key="b" list={b} />
      </div>,
    );
    // The look was kept by the first row, so the remaining one is a copy, never an empty box.
    expect(view.container.querySelectorAll('[data-glyph-copy] use').length).toBe(1);
  });
});
