/**
 * @file registry.test.ts
 * @description Tests which viewer the preview registry picks for a file: by extension first (uploads often arrive as octet-stream), then by MIME type, and which images need the server's decoded variant.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { viewerFor } from './registry';
import { needsDecodedVariant, viewerIdFor, type ViewerId } from './viewerIds';

const id = (name: string, mime = '') => viewerIdFor({ name, mime });

describe('viewerIdFor', () => {
  it('picks the viewer of every v1 format', () => {
    expect(id('a.png', 'image/png')).toBe('image');
    expect(id('logo.svg', 'image/svg+xml')).toBe('image');
    expect(id('x.heic')).toBe('image');
    expect(id('doc.pdf', 'application/pdf')).toBe('pdf');
    expect(id('clip.mp4', 'video/mp4')).toBe('media');
    expect(id('song.mp3')).toBe('audio');
    expect(id('notes.txt', 'text/plain')).toBe('text');
    expect(id('main.go')).toBe('text');
    expect(id('data.json', 'application/json')).toBe('text');
    expect(id('readme.md', 'text/markdown')).toBe('markdown');
    expect(id('table.csv', 'text/csv')).toBe('sheet');
    expect(id('book.xlsx')).toBe('sheet');
    expect(id('letter.docx')).toBe('docx');
    expect(id('bundle.zip', 'application/zip')).toBe('archive');
    expect(id('comic.cbz')).toBe('comic');
  });

  it('lets the extension win over a vague MIME type, and the MIME type decide when there is no known extension', () => {
    expect(id('table.csv', 'text/plain')).toBe('sheet');
    expect(id('readme.md', 'application/octet-stream')).toBe('markdown');
    expect(id('noext', 'image/webp')).toBe('image');
    expect(id('script', 'text/x-python')).toBe('text');
  });

  it('has no viewer for anything else (the generic card shows it)', () => {
    expect(id('opaque.bin', 'application/octet-stream')).toBeNull();
    expect(viewerFor({ name: 'opaque.bin', mime: '' })).toBeNull();
  });

  it('marks the viewers the zoom tools apply to', () => {
    expect(viewerFor({ name: 'a.png', mime: '' })?.zoomable).toBe(true);
    expect(viewerFor({ name: 'a.pdf', mime: '' })?.zoomable).toBe(true);
    expect(viewerFor({ name: 'a.txt', mime: '' })?.zoomable).toBe(false);
  });
});

/** The common extensions, with the viewer that shows each. */
const TOP_TYPES: ReadonlyArray<[string, ViewerId]> = [
  ['pdf', 'pdf'], ['docx', 'docx'], ['xlsx', 'sheet'], ['pptx', 'slides'], ['odt', 'odt'], ['ods', 'sheet'], ['odp', 'slides'], ['csv', 'sheet'], ['tsv', 'sheet'],
  ['md', 'markdown'], ['txt', 'text'], ['rs', 'text'], ['sql', 'text'], ['yaml', 'text'], ['json', 'text'], ['svg', 'image'], ['heic', 'image'],
  ['cr2', 'image'], ['cr3', 'image'], ['nef', 'image'], ['arw', 'image'], ['dng', 'image'], ['orf', 'image'], ['rw2', 'image'], ['raf', 'image'], ['pef', 'image'], ['srw', 'image'],
  ['mp4', 'media'], ['mov', 'media'], ['mp3', 'audio'], ['flac', 'audio'], ['zip', 'archive'], ['stl', 'model3d'], ['3mf', 'model3d'], ['epub', 'epub'],
];

describe('the top 20 file types', () => {
  it.each(TOP_TYPES)('%s opens in the %s viewer', (ext, viewer) => {
    expect(id(`file.${ext}`)).toBe(viewer);
    expect(id(`FILE.${ext.toUpperCase()}`)).toBe(viewer);
  });

  it('resolves by MIME type when the name has no known extension', () => {
    expect(id('x', 'model/stl')).toBe('model3d');
    expect(id('x', 'application/sla')).toBe('model3d');
    expect(id('x', 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml')).toBe('model3d');
    expect(id('x', 'application/epub+zip')).toBe('epub');
    expect(id('x', 'application/vnd.oasis.opendocument.presentation')).toBe('slides');
    expect(id('x', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')).toBe('slides');
    expect(id('x', 'audio/flac')).toBe('audio');
    expect(id('x', 'video/quicktime')).toBe('media');
  });

  it('gives the 3D pane its own layout and every viewer id a viewer', () => {
    expect(viewerFor({ name: 'a.stl', mime: '' })?.layout).toBe('model');
    for (const [ext] of TOP_TYPES) expect(viewerFor({ name: `f.${ext}`, mime: '' })).not.toBeNull();
  });

  it('falls back to the card for unknown extensions', () => {
    expect(viewerFor({ name: 'thing.xyz', mime: 'application/octet-stream' })).toBeNull();
    expect(viewerFor({ name: 'disk.iso', mime: '' })).toBeNull();
  });
});

describe('needsDecodedVariant', () => {
  it('is true for camera raws, which are shown through the server preview', () => {
    for (const ext of ['cr2', 'cr3', 'nef', 'arw', 'dng', 'orf', 'rw2', 'raf', 'pef', 'srw']) expect(needsDecodedVariant({ name: `a.${ext}`, mime: '' })).toBe(true);
  });

  it('is true for HEIC and TIFF, which browsers do not all decode', () => {
    expect(needsDecodedVariant({ name: 'IMG_1.HEIC', mime: '' })).toBe(true);
    expect(needsDecodedVariant({ name: 'x', mime: 'image/heif' })).toBe(true);
    expect(needsDecodedVariant({ name: 'scan.tiff', mime: '' })).toBe(true);
    expect(needsDecodedVariant({ name: 'a.jpg', mime: 'image/jpeg' })).toBe(false);
  });
});
