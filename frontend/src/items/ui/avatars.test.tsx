/**
 * @file avatars.test.tsx
 * @description Tests the avatar color and initials, the avatar stack (limit, +N, group name) and the "edited by" line.
 * Used by: vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { avatarTone, initialsOf } from './avatarTone';
import { AvatarStack } from './AvatarStack';
import { editedByLine, editorOf } from './editedByLine';

describe('avatarTone', () => {
  it('gives a user the same color every time', () => {
    expect(avatarTone('user-a')).toEqual(avatarTone('user-a'));
  });
});

describe('initialsOf', () => {
  it('takes up to two initials and falls back to a question mark', () => {
    expect(initialsOf('Mila Vos')).toBe('MV');
    expect(initialsOf('mila')).toBe('M');
    expect(initialsOf('Ann Marie Lee')).toBe('AM');
    expect(initialsOf('  ')).toBe('?');
  });
});

describe('AvatarStack', () => {
  const people = ['Ann', 'Ben', 'Cy', 'Di', 'Ed'].map((name) => ({ user: `u-${name}`, name }));

  it('renders nothing for nobody', () => {
    const { container } = render(<AvatarStack people={[]} label="People here" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows three avatars and +2 for the rest, with every name in the group label', () => {
    render(<AvatarStack people={people} label="People here" />);
    expect(screen.getByRole('group', { name: 'People here: Ann, Ben, Cy, Di, Ed' })).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.queryByText('D')).not.toBeInTheDocument();
  });

  it('overlaps the avatars by 8 px and rings them in the paper color', () => {
    render(<AvatarStack people={people.slice(0, 2)} label="People here" />);
    const second = screen.getByText('B');
    expect(second.className).toContain('-ml-2');
    expect(second.className).toContain('border-[var(--paper)]');
  });
});

describe('editedByLine', () => {
  const now = Date.parse('2026-10-20T12:00:00Z');
  it('joins the editor and the time', () => {
    expect(editedByLine('Mila', '2026-10-20T11:48:00Z', now)).toBe('Mila · 12 minutes ago');
  });
  it('leaves the name out when it is unknown, and everything out without a time', () => {
    expect(editedByLine('Someone', '2026-10-20T11:48:00Z', now)).toBe('12 minutes ago');
    expect(editedByLine('Mila', '', now)).toBe('');
  });
});

describe('editorOf', () => {
  it('prefers the recorded editor and falls back to the last writer', () => {
    expect(editorOf({ lastEditedBy: 'a', updatedBy: 'b' })).toBe('a');
    expect(editorOf({ lastEditedBy: '', updatedBy: 'b' })).toBe('b');
    expect(editorOf({ lastEditedBy: '', updatedBy: '', createdBy: 'c' })).toBe('c');
    expect(editorOf({ lastEditedBy: '', updatedBy: '' })).toBe('');
  });
});
