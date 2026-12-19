/**
 * @file RouteViews.test.tsx
 * @description `/i/<id>` for a folder sends the address to the folder's Drive listing instead of a placeholder.
 */
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Item } from '@/items/types';

let current: Item | undefined;
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useParams: () => ({}), useSearch: () => ({}) }),
  useRouter: () => ({ history: { push: vi.fn() } }),
  Navigate: ({ to, params }: { to: string; params: Record<string, string> }) => <div data-testid="navigate">{to.replace('$folderId', params.folderId ?? '')}</div>,
}));
vi.mock('@/items/useItemById', () => ({ useItemById: () => current }));

const { ItemView } = await import('./RouteViews');

describe('ItemView', () => {
  it('opens a folder in its Drive listing', () => {
    current = { id: 'fold1', name: 'Projects', type: 'folder', parent: '' } as Item;
    const { getByTestId } = render(<ItemView id="fold1" />);
    expect(getByTestId('navigate').textContent).toBe('/drive/f/fold1');
  });
});
