/**
 * @file DocxViewer.test.tsx
 * @description Tests that a Word document shows the server's extracted text at once while the pages are still being rendered.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { FileSource } from '../useFileSource';

vi.mock('./helpers', () => ({ fetchBuffer: () => new Promise(() => undefined) }));
vi.mock('docx-preview', () => ({ renderAsync: () => new Promise(() => undefined) }));

const { DocxViewer } = await import('./DocxViewer');

describe('DocxViewer', () => {
  it('shows the extracted text first while the document renders', () => {
    const item = makeItem({ id: 'd', type: 'file', name: 'Terms.docx', excerpt: 'General terms of delivery' });
    const source = { url: '/x', size: 1000 } as unknown as FileSource;
    render(<DocxViewer item={item} source={source} mode="full" zoom={1} onZoomChange={vi.fn()} />);
    expect(screen.getByTestId('docx-first-look')).toHaveTextContent('General terms of delivery');
  });
});
