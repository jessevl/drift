/**
 * @file useFieldIntoView.test.tsx
 * @description A focused field under the tab bar is scrolled clear of it; one already in the clear band is left alone.
 * Used by: Vitest.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { revealField } from './useFieldIntoView';

function setup(fieldTop: number) {
  document.body.innerHTML = '<main id="main"><div id="box" style="overflow-y:auto"><input id="f"/></div></main><nav class="fr-tabs"></nav>';
  const main = document.getElementById('main') as HTMLElement;
  main.style.setProperty('--stage-pin', '100px');
  const box = document.getElementById('box') as HTMLElement;
  Object.defineProperty(box, 'scrollHeight', { value: 2000 });
  Object.defineProperty(box, 'clientHeight', { value: 700 });
  box.scrollBy = vi.fn() as unknown as typeof box.scrollBy;
  const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  main.getBoundingClientRect = () => rect(0, 756);
  (document.querySelector('.fr-tabs') as HTMLElement).getBoundingClientRect = () => rect(756, 844);
  const field = document.getElementById('f') as HTMLElement;
  field.getBoundingClientRect = () => rect(fieldTop, fieldTop + 44);
  return { main, box, field };
}

describe('revealField', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });
  it('scrolls a field that sits under the tab bar up above it', () => {
    const { main, box, field } = setup(730);
    revealField(field, main);
    // bottom 774 vs a floor of 756 - 8: scroll by 26.
    expect(box.scrollBy).toHaveBeenCalledWith({ top: 26 });
  });
  it('leaves a field in the clear band alone', () => {
    const { main, box, field } = setup(300);
    revealField(field, main);
    expect(box.scrollBy).not.toHaveBeenCalled();
  });
  it('scrolls a field hidden under the header down into view', () => {
    const { main, box, field } = setup(60);
    revealField(field, main);
    expect(box.scrollBy).toHaveBeenCalledWith({ top: -48 });
  });
});
