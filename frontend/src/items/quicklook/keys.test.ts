/**
 * @file keys.test.ts
 * @description Space closes Quick Look from the dialog itself and from plain content, and never from a field, an editor or a button; the zoom keys step a photo through its true-scale stops (1 for 100 %, Z between fit and 100 %) and a PDF or comic by a quarter of fit.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { ownsKey, spaceClosesQuickLook, zoomForKey } from './keys';

function el(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  const target = host.firstElementChild;
  if (!(target instanceof HTMLElement)) throw new Error('no element');
  return target;
}

describe('spaceClosesQuickLook', () => {
  it('closes from the dialog and from plain content', () => {
    expect(spaceClosesQuickLook(el('<div tabindex="-1"></div>'))).toBe(true);
    expect(spaceClosesQuickLook(el('<div><p>text</p></div>').firstElementChild)).toBe(true);
  });
  it('leaves Space to fields and editors', () => {
    expect(spaceClosesQuickLook(el('<input />'))).toBe(false);
    expect(spaceClosesQuickLook(el('<textarea></textarea>'))).toBe(false);
    const editor = el('<div contenteditable="true"><p>inside</p></div>');
    expect(spaceClosesQuickLook(editor.firstElementChild)).toBe(false);
    expect(spaceClosesQuickLook(el('<div role="textbox"></div>'))).toBe(false);
    const codeMirror = el('<div class="cm-content" contenteditable="true"><div class="cm-line"><span>text</span></div></div>');
    expect(spaceClosesQuickLook(codeMirror.querySelector('span'))).toBe(false);
  });
  it('leaves Space to the button it activates', () => {
    expect(spaceClosesQuickLook(el('<button>Go</button>'))).toBe(false);
    expect(spaceClosesQuickLook(el('<a href="/x">x</a>'))).toBe(false);
  });
});

describe('ownsKey', () => {
  it('is false for non-elements and plain divs', () => {
    expect(ownsKey(null)).toBe(false);
    expect(ownsKey(el('<div></div>'))).toBe(false);
  });
});

describe('zoomForKey', () => {
  // A photo that fits at 25 %: 100 % is 4× fit.
  const FIT = 0.25;

  it('steps a photo through its stops, 1 shows 100 % and Z toggles fit and 100 %', () => {
    expect(zoomForKey('+', 1, FIT)).toBe(2);
    expect(zoomForKey('=', 2, FIT)).toBe(4);
    expect(zoomForKey('-', 4, FIT)).toBe(2);
    expect(zoomForKey('1', 1, FIT)).toBe(4);
    expect(zoomForKey('z', 1, FIT)).toBe(4);
    expect(zoomForKey('Z', 4, FIT)).toBe(1);
    expect(zoomForKey('0', 4, FIT)).toBe(1);
  });

  it('steps by a quarter of fit without a true scale, where 1 and Z do nothing', () => {
    expect(zoomForKey('+', 1, null)).toBe(1.25);
    expect(zoomForKey('-', 1, null)).toBe(1);
    expect(zoomForKey('0', 3, null)).toBe(1);
    expect(zoomForKey('1', 1, null)).toBeNull();
    expect(zoomForKey('z', 1, null)).toBeNull();
  });

  it('is null for other keys', () => {
    expect(zoomForKey('x', 1, FIT)).toBeNull();
    expect(zoomForKey('ArrowRight', 1, FIT)).toBeNull();
  });
});
