/**
 * @file markdownRender.test.ts
 * @description Tests the Markdown renderer: task-list checkboxes, footnotes, sanitizing of HTML in the file, and the handling of relative image links.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { relativeImageSources, renderMarkdown, rewriteImages, relativePathOf } from './markdownRender';

describe('renderMarkdown', () => {
  it('renders task lists as disabled checkboxes', async () => {
    const html = await renderMarkdown('- [x] done\n- [ ] open');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const boxes = [...doc.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
    expect(boxes).toHaveLength(2);
    expect(boxes.every((box) => box.disabled)).toBe(true);
    expect(boxes[0]?.checked).toBe(true);
    expect(boxes[1]?.checked).toBe(false);
  });

  it('numbers footnotes in order of use and links both ways', async () => {
    const html = await renderMarkdown('Alpha[^b] and beta[^a].\n\n[^a]: Note A\n[^b]: Note B with *emphasis*');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const refs = [...doc.querySelectorAll('sup.fnref a')];
    expect(refs.map((a) => a.textContent)).toEqual(['1', '2']);
    expect(refs[0]?.getAttribute('href')).toBe('#fn-b');
    const notes = [...doc.querySelectorAll('.footnotes li')];
    expect(notes[0]?.id).toBe('fn-b');
    expect(notes[0]?.innerHTML).toContain('<em>emphasis</em>');
    expect(notes[0]?.querySelector('a')?.getAttribute('href')).toBe('#fnref-b');
    expect(html).not.toContain('[^');
  });

  it('leaves references without a definition and code alone', async () => {
    const html = await renderMarkdown('Keep [^x] and `[^y]`.\n\n```\n[^y]: not a note\n```\n\n[^y]: real');
    expect(html).toContain('[^x]');
    expect(html).toContain('<code>[^y]</code>');
    expect(html).toContain('[^y]: not a note');
    expect(html).not.toContain('class="footnotes"');
  });

  it('strips scripts, handlers and javascript links', async () => {
    const html = await renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n[go](javascript:alert(3))\n\n<iframe src="https://example.com"></iframe>');
    expect(html).not.toMatch(/<script|onerror|javascript:|<iframe/i);
  });
});

describe('relative images', () => {
  it('resolves relative paths into steps up and folder names', () => {
    expect(relativePathOf('a.png')).toEqual({ up: 0, segments: ['a.png'] });
    expect(relativePathOf('./my%20pic.png')).toEqual({ up: 0, segments: ['my pic.png'] });
    expect(relativePathOf('sub/a.png')).toEqual({ up: 0, segments: ['sub', 'a.png'] });
    expect(relativePathOf('../a.png')).toEqual({ up: 1, segments: ['a.png'] });
    expect(relativePathOf('sub/../../x/a.png?v=2')).toEqual({ up: 1, segments: ['x', 'a.png'] });
    expect(relativePathOf('sub/')).toBeNull();
    expect(relativePathOf('..')).toBeNull();
    expect(relativePathOf('https://x.test/a.png')).toBeNull();
    expect(relativePathOf('/a.png')).toBeNull();
  });

  it('lists relative sources and drops unresolved ones so the app origin is never requested', () => {
    const html = '<p><img src="a.png" alt="A"><img src="https://x.test/b.png" alt="B"><img src="c.png" alt="C"></p>';
    expect(relativeImageSources(html)).toEqual(['a.png', 'c.png']);
    const out = rewriteImages(html, new Map([['a.png', 'blob:resolved']]));
    expect(out).toContain('src="blob:resolved"');
    expect(out).toContain('src="https://x.test/b.png"');
    expect(out).not.toContain('c.png');
  });
});
