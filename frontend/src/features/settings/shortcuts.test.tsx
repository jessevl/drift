/**
 * @file shortcuts.test.tsx
 * @description The shortcuts sheet lists the page editor's keys.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ShortcutsSheet } from './shortcuts';

describe('the shortcuts sheet', () => {
  it("lists the page editor's keys", () => {
    render(<ShortcutsSheet />);
    for (const label of [
      'Insert a block',
      'Link to a page, task or item',
      'Move the block up or down',
      'Select to the start or end of the page',
      'Check or uncheck the to-do',
      'Rewrite with AI (when AI is on)',
      'Link the selected text',
      'Select the blocks at the caret',
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });
});
