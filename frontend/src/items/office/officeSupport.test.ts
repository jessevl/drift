/**
 * @file officeSupport.test.ts
 * @description Tests which files the document editor opens: Word, Excel and PowerPoint files, never ODF, legacy formats, PDF, text the text editor owns, or items that are not files.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { editorNames, extensionOf, opensInOfficeEditor } from './officeSupport';

const file = (name: string, extra: { mime?: string; size?: number } = {}) => makeItem({ id: 'x', type: 'file', name, ...extra });

describe('officeSupport', () => {
  it('reads extensions in lower case', () => {
    expect(extensionOf('Plan.DOCX')).toBe('docx');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
    expect(extensionOf('README')).toBe('');
    expect(extensionOf('.hidden')).toBe('');
    expect(extensionOf('trailing.')).toBe('');
  });

  it('opens Word, Excel and PowerPoint files, in any case', () => {
    expect(opensInOfficeEditor(file('a.docx'))).toBe(true);
    expect(opensInOfficeEditor(file('a.XLSX'))).toBe(true);
    expect(opensInOfficeEditor(file('a.pptx'))).toBe(true);
  });

  it('leaves ODF, legacy Office formats, PDF and the rest to their previews', () => {
    for (const name of ['a.odt', 'a.ods', 'a.odp', 'a.doc', 'a.xls', 'a.ppt', 'a.pdf', 'a.zip', 'README']) {
      expect(opensInOfficeEditor(file(name))).toBe(false);
    }
  });

  it('offers nothing for items that are not files, nor for text the text editor opens', () => {
    expect(opensInOfficeEditor(makeItem({ id: 'x', type: 'page', name: 'a.docx' }))).toBe(false);
    expect(opensInOfficeEditor(makeItem({ id: 'x', type: 'folder', name: 'a.docx' }))).toBe(false);
    expect(opensInOfficeEditor(file('a.txt', { mime: 'text/plain', size: 100 }))).toBe(false);
    expect(opensInOfficeEditor(file('a.csv', { mime: 'text/csv', size: 100 }))).toBe(false);
  });

  it('names the editors for a tooltip', () => {
    expect(editorNames([{ name: 'Ann' }, { name: '' }])).toBe('Ann, Someone');
  });
});
