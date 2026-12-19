/**
 * @file RootLayout.linkDevice.test.tsx
 * @description The root layout around /link-device: nobody signed in sees the sign-in form (not the page), and once signed in the page opens on the same address with its whole query, as a screen of its own and not inside the workspace shell.
 * Used by: Vitest.
 */
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter, useRouterState } from '@tanstack/react-router';

// The session phase is a tiny store, so changing it re-renders the layout like a real sign-in does.
const session = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let phase: 'starting' | 'signed-out' | 'ready' = 'signed-out';
  return {
    get phase() { return phase; },
    set(next: typeof phase) { phase = next; listeners.forEach((l) => l()); },
    subscribe(l: () => void) { listeners.add(l); return () => void listeners.delete(l); },
  };
});
vi.mock('./useAppSession', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useAppSession: () => ({
      phase: useSyncExternalStore(session.subscribe, () => session.phase),
      errorMessage: null, sessionExpired: false, workspaceError: null, retry: vi.fn(), signInAgain: vi.fn(), dismissWorkspaceError: vi.fn(), openFirstWorkspace: vi.fn(),
    }),
  };
});
vi.mock('./AppProviders', () => ({ AppProviders: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('./AppShell', () => ({ AppShell: () => <div>workspace shell</div> }));
vi.mock('./pwa/UpdateBanner', () => ({ UpdateBanner: () => null }));
vi.mock('@/features/auth/LoginForm', () => ({ LoginForm: () => <div>sign-in form</div> }));
vi.mock('@/features/auth/SessionExpiredModal', () => ({ SessionExpiredModal: () => null }));
vi.mock('@/features/settings/workspace/WorkspaceAccessErrorModal', () => ({ WorkspaceAccessErrorModal: () => null }));

import { RootLayout } from './RootLayout';

const QUERY = '?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&name=Pixel%209&return=drift%3A%2F%2Flink';

// The router may write the query again (a space as "+"); what must survive is what it says.
function Page() {
  const search = useRouterState({ select: (s) => s.location.searchStr });
  return <div>link page {JSON.stringify(Object.fromEntries(new URLSearchParams(search)))}</div>;
}

function mount() {
  const root = createRootRoute({ component: RootLayout });
  const link = createRoute({ getParentRoute: () => root, path: '/link-device', component: Page });
  const router = createRouter({ routeTree: root.addChildren([link]), history: createMemoryHistory({ initialEntries: [`/link-device${QUERY}`] }) });
  render(<RouterProvider router={router} />);
}

beforeEach(() => {
  session.set('signed-out');
});

describe('RootLayout and /link-device', () => {
  it('asks for the sign-in first, then shows the page with the whole query, outside the shell', async () => {
    mount();
    expect(await screen.findByText('sign-in form')).toBeInTheDocument();
    expect(screen.queryByText(/link page/)).not.toBeInTheDocument();

    await act(async () => {
      session.set('ready');
    });
    const query = { challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', name: 'Pixel 9', return: 'drift://link' };
    expect(await screen.findByText(`link page ${JSON.stringify(query)}`)).toBeInTheDocument();
    expect(screen.queryByText('sign-in form')).not.toBeInTheDocument();
    expect(screen.queryByText('workspace shell')).not.toBeInTheDocument();
  });

  it('keeps every other route inside the shell', async () => {
    session.set('ready');
    const root = createRootRoute({ component: RootLayout });
    const other = createRoute({ getParentRoute: () => root, path: '/drive', component: () => <div>drive page</div> });
    const router = createRouter({ routeTree: root.addChildren([other]), history: createMemoryHistory({ initialEntries: ['/drive'] }) });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText('workspace shell')).toBeInTheDocument();
  });
});
