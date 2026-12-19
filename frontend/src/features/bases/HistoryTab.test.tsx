/**
 * @file HistoryTab.test.tsx
 * @description The record history lists field changes and the comments added to the record.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BaseDoc } from '@/items/bases/types';

vi.mock('@/items/ui/PersonAvatar', () => ({ PersonAvatar: () => null }));
vi.mock('@/api/baseTransferApi', () => ({
  fetchRowHistory: vi.fn(() =>
    Promise.resolve([
      { id: 'e2', created: '2026-11-13 10:00:00.000Z', actor: 'u1', field: '_comment', before: null, after: { comment: 'c1', text: 'Looks good @Ana' } },
      { id: 'e1', created: '2026-11-13 09:00:00.000Z', actor: 'u1', field: 'f_name', before: 'Old', after: 'New' },
    ]),
  ),
}));

const { HistoryTab } = await import('./HistoryTab');

const doc = { version: 1, primaryField: 'f_name', fields: { f_name: { id: 'f_name', name: 'Name', type: 'text' } }, fieldOrder: ['f_name'], views: {}, viewOrder: [] } as unknown as BaseDoc;

describe('HistoryTab', () => {
  it('shows comments beside the changes', async () => {
    render(<HistoryTab doc={doc} baseId="b1" rowId="r1" version="1" />);
    expect(await screen.findByTestId('history-comment')).toHaveTextContent('Looks good @Ana');
    expect(screen.getByText('commented', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
  });
});
