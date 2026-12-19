/**
 * @file MiniPage.test.tsx
 * @description Tests that the palette's mini page splits the excerpt into lines, drops a first line that repeats the title, and shows the title once.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { excerptLines } from './excerptLines';
import { MiniPage } from './MiniPage';

describe('excerptLines', () => {
  it('splits the stored excerpt at its block separators', () => {
    expect(excerptLines('Intro / Second line', 'Plan.dpage')).toEqual(['Intro', 'Second line']);
  });

  it('drops a first line that is the page name, ignoring case and the extension', () => {
    expect(excerptLines('welcome to drift / Drift is a workspace', 'Welcome to Drift.dpage')).toEqual(['Drift is a workspace']);
  });

  it('drops the title from the start of a line it opens', () => {
    expect(excerptLines('Welcome to Drift Drift is a workspace', 'Welcome to Drift.dpage')).toEqual(['Drift is a workspace']);
  });

  it('keeps at most five lines', () => {
    expect(excerptLines('a / b / c / d / e / f / g', 'Other')).toHaveLength(5);
  });
});

describe('MiniPage', () => {
  it('draws the title once and the opening lines as paragraphs', () => {
    render(<MiniPage item={makeItem({ id: 'p', type: 'page', name: 'Trip.dpage', excerpt: 'Trip / Pack the bags / Book the train' })} />);
    expect(screen.getAllByText('Trip')).toHaveLength(1);
    expect(screen.getByText('Pack the bags')).toBeInTheDocument();
    expect(screen.getByText('Book the train')).toBeInTheDocument();
  });
});
