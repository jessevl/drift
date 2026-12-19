/**
 * @file glyphKinds.test.ts
 * @description Tests which glyph kind an item gets: the registry types, and the family of a plain file from its MIME type and extension.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { fileFamilyOf, glyphKindOf, kindLabel } from './glyphKinds';

describe('fileFamilyOf', () => {
  it.each([
    ['report.pdf', '', 'pdf'],
    ['photo.JPG', '', 'image'],
    ['plan.dwg', 'image/vnd.dwg', 'other'],
    ['clip.mov', '', 'video'],
    ['song.flac', '', 'audio'],
    ['notes.docx', '', 'document'],
    ['budget.xlsx', '', 'sheet'],
    ['backup.tar', '', 'archive'],
    ['site.url', '', 'shortcut'],
    ['deck.pptx', '', 'slides'],
    ['old.ppt', '', 'slides'],
    ['readme.md', '', 'text'],
    ['letter.rtf', '', 'text'],
    ['main.go', '', 'code'],
    ['app.TSX', '', 'code'],
    ['data.json', '', 'code'],
    ['book.epub', '', 'ebook'],
    ['disc.iso', '', 'disk'],
    ['setup.exe', '', 'executable'],
    ['notes.odt', '', 'document'],
    ['sheet.ods', '', 'sheet'],
    ['logo.svg', '', 'image'],
    ['a.7z', '', 'archive'],
    ['mix.wav', '', 'audio'],
    ['rec.mkv', '', 'video'],
    ['tool.py', '', 'code'],
    ['lib.rs', '', 'code'],
    ['page.html', '', 'code'],
    ['style.css', '', 'code'],
    ['conf.yml', '', 'code'],
    ['query.sql', '', 'code'],
    ['run.sh', '', 'code'],
    ['pic.gif', '', 'image'],
    ['art.psd', '', 'image'],
    ['photo.heic', '', 'image'],
    ['talk.key', '', 'slides'],
    ['table.csv', '', 'sheet'],
    ['pack.rar', '', 'archive'],
    ['installer.dmg', '', 'disk'],
    ['tool.jar', '', 'executable'],
    ['data.bin', '', 'other'],
    ['no-extension', '', 'other'],
    ['.hidden', '', 'other'],
  ] as const)('%s (mime %j) is %s', (name, mime, family) => {
    expect(fileFamilyOf({ name, mime })).toBe(family);
  });

  it('prefers a specific MIME type to the extension', () => {
    expect(fileFamilyOf({ name: 'scan.bin', mime: 'application/pdf' })).toBe('pdf');
    expect(fileFamilyOf({ name: 'x.bin', mime: 'image/webp' })).toBe('image');
    expect(fileFamilyOf({ name: 'x.bin', mime: 'video/mp4' })).toBe('video');
    expect(fileFamilyOf({ name: 'x.bin', mime: 'application/zip' })).toBe('archive');
    expect(fileFamilyOf({ name: 'x.bin', mime: 'text/csv' })).toBe('sheet');
    expect(fileFamilyOf({ name: 'x.bin', mime: 'text/plain' })).toBe('text');
    expect(fileFamilyOf({ name: 'x.bin', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })).toBe('slides');
  });

  it('falls back to the extension for a generic MIME type', () => {
    expect(fileFamilyOf({ name: 'photo.png', mime: 'application/octet-stream' })).toBe('image');
  });
});

describe('glyphKindOf', () => {
  it('gives folders and native items their own kind whatever the name', () => {
    expect(glyphKindOf({ type: 'folder', name: 'photo.png', mime: '' })).toBe('folder');
    expect(glyphKindOf({ type: 'page', name: 'Budget.dpage', mime: '' })).toBe('page');
    expect(glyphKindOf({ type: 'tasks', name: 'Todo.dtasks', mime: '' })).toBe('tasks');
    expect(glyphKindOf({ type: 'whiteboard', name: 'Map.dboard', mime: '' })).toBe('whiteboard');
  });

  it('gives a plain file its family', () => {
    expect(glyphKindOf({ type: 'file', name: 'a.pdf', mime: '' })).toBe('pdf');
  });
});

describe('kindLabel', () => {
  it('names every kind in words', () => {
    expect(kindLabel('tasks')).toBe('Task list');
    expect(kindLabel('pdf')).toBe('PDF');
    expect(kindLabel('other')).toBe('File');
  });
});
