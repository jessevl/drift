/**
 * @file markdownBlocks.test.ts
 * @description Tests the Markdown to blocks converter used by paste: block types, marks, links, nested and to-do lists, quotes, code, tables, dividers, and what counts as Markdown.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { looksLikeMarkdown, markdownToBlocks, plainTextToBlocks } from './markdownBlocks';
import { liftPictures } from './liftPictures';

const kinds = (md: string) => markdownToBlocks(md).map((b) => b.type);
const children = (md: string, index = 0) => (markdownToBlocks(md)[index]?.value[0] as { children: Array<Record<string, unknown>> }).children;

describe('markdownToBlocks', () => {
  it('makes headings, paragraphs, quotes and dividers in order', () => {
    expect(kinds('# One\n\n## Two\n\n#### Four\n\ntext\n\n> quoted\n\n---\n')).toEqual(['HeadingOne', 'HeadingTwo', 'HeadingThree', 'Paragraph', 'Blockquote', 'Divider']);
    expect(markdownToBlocks('# a\n\nb').map((b) => b.meta.order)).toEqual([0, 1]);
  });

  it('keeps bold, italic, strike and code marks and links', () => {
    expect(children('a **b** *c* ~~d~~ `e`')).toEqual([{ text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', italic: true }, { text: ' ' }, { text: 'd', strike: true }, { text: ' ' }, { text: 'e', code: true }]);
    const link = children('see [Drift](https://example.com) now');
    expect(link.map((c) => c.type ?? 'text')).toEqual(['text', 'link', 'text']);
    expect((link[1] as { props: { url: string } }).props.url).toBe('https://example.com');
  });

  it('puts a text leaf around a link at the start or end', () => {
    expect(children('[a](https://x.y)').map((c) => c.type ?? 'text')).toEqual(['text', 'link', 'text']);
  });

  it('makes bullet, numbered and to-do lists, nested by depth', () => {
    const blocks = markdownToBlocks('- a\n  - b\n1. one\n\n- [ ] open\n- [x] done\n');
    expect(blocks.map((b) => [b.type, b.meta.depth])).toEqual([
      ['BulletedList', 0],
      ['BulletedList', 1],
      ['NumberedList', 0],
      ['TodoList', 0],
      ['TodoList', 0],
    ]);
    expect((blocks[3]?.value[0] as { props: { checked: boolean } }).props.checked).toBe(false);
    expect((blocks[4]?.value[0] as { props: { checked: boolean } }).props.checked).toBe(true);
  });

  it('makes a code fence one code block that keeps its lines, blank ones and spaces, and its language', () => {
    const blocks = markdownToBlocks('```js\nconst x = 1;\n\n  return x;\n```');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('Code');
    expect(blocks[0]?.value[0]).toMatchObject({ type: 'code', children: [{ text: 'const x = 1;\n\n  return x;' }], props: { language: 'js' } });
  });

  it('makes a table with a header row', () => {
    const [table] = markdownToBlocks('| X | Y |\n|---|---|\n| 1 | **2** |\n');
    expect(table?.type).toBe('AdvancedTable');
    const rows = (table?.value[0] as { children: Array<{ children: unknown[] }> }).children;
    expect(rows).toHaveLength(2);
    expect(rows[0]?.children).toHaveLength(2);
  });

  it('makes a picture block of a paragraph that is only a picture, and keeps a picture inside text as its alt text', () => {
    const [image] = markdownToBlocks('![Broken kitchen photo](https://127.0.0.1:1/nope.png)');
    expect(image?.type).toBe('Image');
    expect(image?.value[0]).toMatchObject({ type: 'image', children: [{ text: '' }], props: { nodeType: 'void', src: 'https://127.0.0.1:1/nope.png', alt: 'Broken kitchen photo' } });
    expect(markdownToBlocks('See ![a cat](https://x.y/cat.png) here').map((b) => b.type)).toEqual(['Paragraph']);
    expect(markdownToBlocks('![x](javascript:alert(1))').map((b) => b.type)).toEqual(['Paragraph']);
  });
});

describe('looksLikeMarkdown', () => {
  it('sees block and inline syntax', () => {
    for (const text of ['# Title', 'a\n- b', '1. one', '> q', '```\nx\n```', '| a | b |\n|---|---|\n| 1 | 2 |', 'some **bold** text', 'a [b](https://c.d)', 'run `ls`', '![photo](https://c.d/p.png)']) expect(looksLikeMarkdown(text)).toBe(true);
  });
  it('leaves plain prose alone', () => {
    for (const text of ['', 'Just a sentence, with punctuation.', 'two\nplain lines', 'a-b and 2 * 3 = 6', '#hashtag', 'costs $5 - or so']) expect(looksLikeMarkdown(text)).toBe(false);
  });
});

describe('plainTextToBlocks', () => {
  const texts = (text: string) => plainTextToBlocks(text).map((b) => (b.value[0] as { children: Array<{ text: string }> }).children.map((c) => c.text).join(''));
  it('makes one paragraph per run of lines, split by blank lines', () => {
    expect(plainTextToBlocks('Hello world').map((b) => b.type)).toEqual(['Paragraph']);
    expect(texts('Para A\n\nPara B\nstill B\r\n\r\n  \n\nPara C\n')).toEqual(['Para A', 'Para B\nstill B', 'Para C']);
    expect(plainTextToBlocks('a\n\nb').map((b) => b.meta.order)).toEqual([0, 1]);
  });
  it('reads nothing as Markdown', () => {
    expect(texts('2 * 3 * 4 and snake_case_name')).toEqual(['2 * 3 * 4 and snake_case_name']);
  });
});

describe('liftPictures', () => {
  const lifted = (html: string) => {
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    return { found: liftPictures(body), html: body.innerHTML };
  };
  it('takes a picture from the web out of its paragraph and link, in its place', () => {
    expect(lifted('<p>Before</p><p><a href="https://x.org"><img src="https://x.org/a.png"></a></p><p>After</p>')).toEqual({ found: true, html: '<p>Before</p><img src="https://x.org/a.png"><p>After</p>' });
    expect(lifted('<div><p>One</p><img src="https://x.org/a.png"><p>Two</p></div>').html).toBe('<div><p>One</p></div><img src="https://x.org/a.png"><div><p>Two</p></div>');
  });
  it('leaves pictures that are not from the web, and says when there is none', () => {
    expect(lifted('<p><img src="data:image/png;base64,AAAA"></p>')).toEqual({ found: false, html: '<p><img src="data:image/png;base64,AAAA"></p>' });
  });
});
