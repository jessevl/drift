/**
 * @file AppTabBar.test.tsx
 * @description Tests the phone tab bar: labelled tabs with the create button in the middle, the active tab marked, a Spaces sheet that holds Whiteboards, Bases and search, and the current tab tapped again: to the top, then the tree.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '@/stores/uiStore';
import { useEditorChromeStore } from '@/editor/editorChromeStore';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('../useKeyboardInset', () => ({ useKeyboardInset: () => ({ isKeyboardOpen: false, bottomInset: 0 }) }));
vi.mock('./CreateFab', () => ({ CreateFab: () => <button type="button">Create</button> }));
vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ children, href, ...rest }: { children?: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

const { AppTabBar } = await import('./AppTabBar');

beforeEach(() => {
  push.mockReset();
  useUIStore.setState({ paletteOpen: false });
});

describe('AppTabBar', () => {
  it('lists labelled tabs around the create button and marks the current one', () => {
    render(<AppTabBar activeView="tasks" />);
    const bar = screen.getByRole('navigation', { name: 'Views' });
    const order = within(bar)
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(order).toEqual(['Drive', 'Pages', 'Tasks']);
    expect(screen.getByRole('link', { name: 'Tasks' })).toHaveAttribute('aria-current', 'page');
    const create = screen.getByRole('button', { name: 'Create' });
    const pages = screen.getByRole('link', { name: 'Pages' });
    const tasks = screen.getByRole('link', { name: 'Tasks' });
    expect(pages.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(create.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lights Drive, not Spaces, in Photos; Spaces lights for the views that have no tab', () => {
    const { unmount } = render(<AppTabBar activeView="photos" />);
    expect(screen.getByRole('link', { name: 'Drive' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Spaces' })).toHaveAttribute('data-on', 'false');
    unmount();
    render(<AppTabBar activeView="whiteboards" />);
    expect(screen.getByRole('button', { name: 'Spaces' })).toHaveAttribute('data-on', 'true');
  });

  it('opens a sheet from Spaces with the other views and search', () => {
    render(<AppTabBar activeView="drive" />);
    fireEvent.click(screen.getByRole('button', { name: 'Spaces' }));
    const sheet = screen.getByRole('menu', { name: 'More views' });
    expect(within(sheet).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Whiteboards', 'Bases', 'Search']);
    fireEvent.click(within(sheet).getByRole('menuitem', { name: 'Whiteboards' }));
    expect(push).toHaveBeenCalledWith('/whiteboards');
    expect(screen.queryByRole('menu', { name: 'More views' })).toBeNull();
  });

  it('steps aside while a page editor has focus, for the editor toolbar', () => {
    useEditorChromeStore.getState().setEditorFocused(true);
    render(<AppTabBar activeView="pages" />);
    expect(screen.queryByRole('navigation', { name: 'Views' })).toBeNull();
    useEditorChromeStore.getState().setEditorFocused(false);
  });

  it('opens the command palette from Spaces', () => {
    render(<AppTabBar activeView="photos" />);
    fireEvent.click(screen.getByRole('button', { name: 'Spaces' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Search' }));
    expect(useUIStore.getState().paletteOpen).toBe(true);
  });

  it('opens the tree when the current tab is tapped again at the top, and scrolls to the top otherwise', () => {
    const browse = vi.fn();
    document.body.innerHTML = '';
    const main = document.createElement('main');
    main.id = 'main';
    const scroller = document.createElement('div');
    scroller.scrollTo = vi.fn();
    main.append(scroller);
    document.body.append(main);
    render(<AppTabBar activeView="pages" onBrowse={browse} />);
    const pages = screen.getByRole('link', { name: 'Pages' });
    fireEvent.click(pages);
    expect(browse).toHaveBeenCalledTimes(1);
    scroller.scrollTop = 200;
    fireEvent.click(pages);
    expect(browse).toHaveBeenCalledTimes(1);
    expect(scroller.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    main.remove();
  });
});
