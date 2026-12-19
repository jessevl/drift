/**
 * @file codeText.test.ts
 * @description The code block's text rules: Tab and Shift+Tab over lines, copied indent, leaving on two empty lines, the fence shortcut.
 */
import { describe, expect, it } from 'vitest';
import { fenceLanguage, indentEdits, leavesOnEnter, newLineAt, type TextEdit } from './codeText';

function apply(text: string, edits: TextEdit[]): string {
  return edits.reduce((acc, e) => acc.slice(0, e.at) + e.insert + acc.slice(e.at + e.remove), text);
}

describe('indentEdits', () => {
  it('Tab with a caret inserts two spaces where the caret is', () => {
    expect(apply('ab', indentEdits('ab', 1, 1, false))).toBe('a  b');
  });
  it('Tab over several lines indents each, and leaves empty lines alone', () => {
    expect(apply('a\n\nb\nc', indentEdits('a\n\nb\nc', 0, 4, false))).toBe('  a\n\n  b\nc');
  });
  it('a selection ending right after a line break does not touch the next line', () => {
    expect(apply('a\nb', indentEdits('a\nb', 0, 2, false))).toBe('  a\nb');
  });
  it('Shift+Tab takes up to two spaces or one tab off each line', () => {
    expect(apply('    a\n b\n\tc\nd', indentEdits('    a\n b\n\tc\nd', 0, 13, true))).toBe('  a\nb\nc\nd');
  });
  it('Shift+Tab with a caret outdents that line', () => {
    expect(apply('x\n  y', indentEdits('x\n  y', 4, 4, true))).toBe('x\ny');
  });
});

describe('newLineAt', () => {
  it('copies the indent of the current line', () => {
    expect(newLineAt('  foo(', 6)).toBe('\n  ');
    expect(newLineAt('a\n\tb', 4)).toBe('\n\t');
  });
  it('copies only the indent before the caret', () => {
    expect(newLineAt('    x', 2)).toBe('\n  ');
  });
});

describe('leavesOnEnter', () => {
  it('is true only at the end after two empty lines', () => {
    expect(leavesOnEnter('a\n\n', 3)).toBe(true);
    expect(leavesOnEnter('a\n', 2)).toBe(false);
    expect(leavesOnEnter('a\n\nb', 4)).toBe(false);
    expect(leavesOnEnter('a\n\n', 1)).toBe(false);
  });
});

describe('fenceLanguage', () => {
  it('reads a fence with or without a language', () => {
    expect(fenceLanguage('```')).toBe('');
    expect(fenceLanguage('```ts')).toBe('ts');
    expect(fenceLanguage(' ```c++ ')).toBe('c++');
  });
  it('ignores other lines', () => {
    expect(fenceLanguage('``')).toBeNull();
    expect(fenceLanguage('```ts code')).toBeNull();
    expect(fenceLanguage('text')).toBeNull();
  });
});
