/**
 * @file assets.test.ts
 * @description Tests for the editor's asset references and for reading a stored document.
 */
import { describe, expect, it } from 'vitest';
import { assetSha, altFromFilename, validateAssetFile, variantForWidth } from './assets';
import { DEFAULT_CONTENT, parseContent } from './setup/content';

const SHA = 'a'.repeat(64);

describe('assetSha', () => {
  it('reads the hash of an asset reference and nothing else', () => {
    expect(assetSha(`asset:${SHA}`)).toBe(SHA);
    expect(assetSha('asset:short')).toBeNull();
    expect(assetSha('https://example.com/a.png')).toBeNull();
    expect(assetSha(null)).toBeNull();
  });
});

describe('validateAssetFile', () => {
  it('accepts the image types and refuses others', () => {
    expect(validateAssetFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull();
    expect(validateAssetFile(new File(['x'], 'a.svg', { type: 'image/svg+xml' }))).not.toBeNull();
  });
});

describe('variantForWidth', () => {
  it('picks the smallest server variant that is sharp enough', () => {
    expect(variantForWidth(200, 2)).toBe('m');
    expect(variantForWidth(500, 1)).toBe('l');
    expect(variantForWidth(896, 2)).toBeUndefined();
  });
});

describe('altFromFilename', () => {
  it('turns a file name into words', () => {
    expect(altFromFilename('team_photo-2024.jpg')).toBe('team photo 2024');
  });
});

describe('parseContent', () => {
  const block = (type: string) => ({ id: 'b', type, meta: { order: 0, depth: 0 }, value: [{ id: 'e', type: 'paragraph', children: [{ text: 'hi' }] }] });

  it('gives an empty page one paragraph', () => {
    expect(parseContent(null)).toBe(DEFAULT_CONTENT);
    expect(parseContent('{}')).toBe(DEFAULT_CONTENT);
  });

  it('keeps blocks, and drops the column layout and table row keys', () => {
    const parsed = parseContent(JSON.stringify({ b: block('Paragraph'), __rowLayout: { blocks: {}, groups: {} }, 't:row:1': {} }));
    expect(Object.keys(parsed)).toEqual(['b']);
  });

  it('skips a block with no type and refuses damaged content', () => {
    expect(Object.keys(parseContent({ a: { value: [] }, b: block('Paragraph') }))).toEqual(['b']);
    expect(() => parseContent('not json')).toThrow();
    expect(() => parseContent({ a: { type: 'Paragraph', value: [] } })).toThrow();
  });

  it('reads a PDF block of an older page as an embed of the same inline file', () => {
    const pdf = { id: 'p', type: 'Pdf', meta: { order: 0, depth: 0 }, value: [{ id: 'e', type: 'pdf', children: [{ text: '' }], props: { nodeType: 'void', src: `asset:${SHA}`, name: 'a.pdf', size: 9, viewMode: 'inline' } }] };
    const parsed = parseContent({ p: pdf });
    expect(parsed.p?.type).toBe('ItemEmbed');
    expect(parsed.p?.value[0]).toMatchObject({ type: 'item-embed', props: { itemId: '', src: `asset:${SHA}`, name: 'a.pdf', size: 9 } });
  });
});
