/**
 * @file RootLayout.tsx
 * @description Wraps every screen in the providers and decides what to show from the session: a splash while starting, the sign-in form when signed out, the routes when ready.
 * Based on planneer@a73f6b2:frontend/src/routes/__root.tsx (the bootstrap and session logic now live in this folder)
 *
 * The account-link pages (reset password, verify e-mail, confirm e-mail change) are public: they work without a session.
 * The ready state is the app shell, which renders the route in its stage. Used by: routes/__root.tsx.
 */
import { Outlet, useRouterState } from '@tanstack/react-router';
import { Spinner } from '@frameer/components/ui/Spinner';
import { Button } from '@frameer/components';
import { LoginForm } from '@/features/auth/LoginForm';
import { SessionExpiredModal } from '@/features/auth/SessionExpiredModal';
import { WorkspaceAccessErrorModal } from '@/features/settings/workspace/WorkspaceAccessErrorModal';
import { AppProviders } from './AppProviders';
import { AppShell } from './AppShell';
import { UpdateBanner } from './pwa/UpdateBanner';
import { useAppSession } from './useAppSession';

const PUBLIC_PATHS = ['/verify-email', '/confirm-email-change'];

export function RootLayout() {
  return (
    <AppProviders>
      <Session />
      {/* The service worker registers on every screen (the sign-in form is installable too), and offers updates. */}
      <UpdateBanner />
    </AppProviders>
  );
}

function Session() {
  const session = useAppSession();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // The setup claim link (/claim/<token>) and Yard's sign-in return (/suite/callback) work without a session too.
  if (PUBLIC_PATHS.includes(pathname) || pathname.startsWith('/claim/') || pathname === '/suite/callback') return <Outlet />;

  switch (session.phase) {
    case 'starting':
      return (
        <div className="flex min-h-screen items-center justify-center bg-[var(--canvas)]" role="status" aria-label="Loading">
          <Spinner size={32} />
        </div>
      );
    case 'signed-out':
      return <LoginForm />;
    case 'error':
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[var(--canvas)] p-4 text-center">
          <h1 className="text-xl font-semibold text-[var(--ink)]">Drift could not start</h1>
          <p className="max-w-md text-sm text-[var(--ink-2)]">{session.errorMessage}</p>
          <Button variant="primary" onClick={session.retry}>
            Try again
          </Button>
        </main>
      );
    case 'ready':
      return (
        <>
          {/* The hand-off page of a phone is a screen of its own, not a page inside the workspace shell. */}
          {pathname === '/link-device' ? <Outlet /> : <AppShell />}
          <SessionExpiredModal isOpen={session.sessionExpired} onSignIn={session.signInAgain} />
          {session.workspaceError ? (
            <WorkspaceAccessErrorModal isOpen reason={session.workspaceError} onSwitchWorkspace={session.openFirstWorkspace} />
          ) : null}
        </>
      );
  }
}
