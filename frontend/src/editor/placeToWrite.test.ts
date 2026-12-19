/**
 * @file placeToWrite.test.ts
 * @description Tests which block takes the caret when a page is opened to be written in.
 */
import { describe, expect, it } from 'vitest';
import { placeToWrite } from './placeToWrite';

const block = (id: string, order: number, text: string, type = 'Paragraph') => ({ id, type, order, text });

describe('placeToWrite', () => {
  it('takes the first empty line after some text', () => {
    expect(placeToWrite([block('h', 0, 'Gratitude', 'HeadingTwo'), block('a', 1, ''), block('p', 2, 'Plans', 'HeadingTwo'), block('b', 3, '')])).toEqual({ id: 'a' });
  });
  it('starts a new paragraph after the last block when no line is empty, never glued to template text', () => {
    expect(placeToWrite([block('b', 1, 'The most important thing', 'TodoList'), block('a', 0, 'Today', 'HeadingTwo')])).toEqual({ after: 'b' });
    expect(placeToWrite([block('b', 1, 'two'), block('a', 0, 'one')])).toEqual({ after: 'b' });
  });
  it('takes an empty to-do after the text, and an empty last block', () => {
    expect(placeToWrite([block('h', 0, 'To do', 'HeadingTwo'), block('t', 1, '', 'TodoList')])).toEqual({ id: 't' });
    expect(placeToWrite([block('only', 0, '')])).toEqual({ id: 'only' });
  });
  it('is null for an empty page', () => {
    expect(placeToWrite([])).toBeNull();
  });
});
