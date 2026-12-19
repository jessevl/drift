/**
 * @file pagesItemActions.test.tsx
 * @description Regression tests: Rename, Tag and Color chosen from a context menu in the Pages tree and the Pages landing show their UI (a text field in place, the tag picker, the color picker), and a page folder's Color editing its index page.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Tree } from '@/app/shell/tree/Tree';
import { ItemOverlays } from '@/items/ItemOverlays';
import { makeItem } from '@/test-utils/items';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useRenameStore } from '@/stores/renameStore';
import { PagesLanding } from './PagesLanding';

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { push: vi.fn() } }),
  useNavigate: () => vi.fn(),
  Link: ({ children, className }: { children: React.ReactNode; className?: string }) => <a href="/x" className={className}>{children}</a>,
}));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: async () => [] }));

const page = makeItem({ id: 'pg', type: 'page', name: 'Budget.dpage' });

beforeEach(() => {
  useItemsStore.getState().applyBulkLoad([page]);
  useItemMenuStore.getState().close();
  useRenameStore.getState().stop();
});

function choose(name: RegExp) {
  fireEvent.click(screen.getByRole('menuitem', { name }));
}

describe.each([
  ['the pages tree', () => <Tree label="Pages" rows={[{ key: 'pg', depth: 0, label: 'Budget.dpage', href: '/i/pg', item: page }]} />, () => fireEvent.contextMenu(screen.getByRole('treeitem'))],
  ['the pages landing', () => <PagesLanding />, () => fireEvent.contextMenu(screen.getByText('Budget'))],
])('%s', (_name, view, openMenu) => {
  it('renames in place from the context menu', () => {
    render(<><ItemOverlays />{view()}</>);
    openMenu();
    choose(/^Rename/);
    expect(screen.getByRole('textbox', { name: /^Rename Budget/ })).toBeInTheDocument();
  });

  it('opens the tag picker from the context menu and keeps it open', () => {
    render(<><ItemOverlays />{view()}</>);
    openMenu();
    choose(/^Tag/);
    expect(screen.getByRole('dialog', { name: 'Tags' })).toBeInTheDocument();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens the color picker from the context menu and keeps it open', () => {
    render(<><ItemOverlays />{view()}</>);
    openMenu();
    choose(/^Icon and color/);
    expect(screen.getByRole('dialog', { name: 'Choose an icon' })).toBeInTheDocument();
  });
});


describe('a page folder', () => {
  it('edits its index page\'s icon and color, the ones the page\'s hero sets', () => {
    const index = makeItem({ id: 'idx', type: 'page', name: 'Plan.dpage', parent: 'pf' });
    const folder = makeItem({ id: 'pf', type: 'folder', name: 'Plan', index: 'idx', nativeCount: 2 });
    useItemsStore.getState().applyBulkLoad([index, folder]);
    render(<><ItemOverlays /><Tree label="Drive" rows={[{ key: 'pf', depth: 0, label: 'Plan.dpages', href: '/i/idx', item: folder }]} /></>);
    fireEvent.contextMenu(screen.getByRole('treeitem'));
    choose(/^Icon and color/);
    expect(useItemMenuStore.getState().overlay?.items.map((item) => item.id)).toEqual(['idx']);
  });
});
