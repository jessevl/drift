/**
 * @file LoginForm.tsx
 * @description The signed-out screen: sign in with e-mail and password, create an account (when the server allows it), or read who to ask when the password is forgotten.
 * Ported from planneer@a73f6b2:frontend/src/components/auth/LoginForm.tsx
 *
 * A closed server does not offer registration.
 * Used by: the root route when nobody is signed in.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from '@/items/icons/lucide';
import { Button, Input, toastError, toastSuccess } from '@frameer/components';
import { requestErrorMessage, useAuthStore } from '@/stores/authStore';
import { useConfigStore } from '@/stores/configStore';
import { FormError } from '@frameer/shell/AuthShell';
import { AuthEmailInput, AuthHint, AuthLink, KeepSignedIn } from '@frameer/shell/AuthParts';
import { ContinueWithYard } from '@frameer/shell/ManagedParts';
import { useSuiteInfo } from '@/stores/suiteStore';
import { startYardSignIn } from './yardSignIn';
import { passwordProblem } from '@/lib/passwordRules';
import { DriftAuthShell } from './DriftAuthShell';

const AUTO_KEY = 'drift-yard-auto';

type Mode = 'sign-in' | 'register' | 'invite';

const TITLES: Record<Mode, { title: string; subtitle: string }> = {
  'sign-in': { title: 'Welcome back', subtitle: 'Sign in to your workspace on this server.' },
  register: { title: 'Create an account', subtitle: 'A workspace of your own, on this server' },
  invite: { title: 'Ask for an invite', subtitle: 'People join a workspace when its owner invites them' },
};


function Submit({ busy, busyLabel, children, disabled }: { busy: boolean; busyLabel: string; children: string; disabled: boolean }) {
  return (
    <Button type="submit" variant="primary" size="md" className="w-full" disabled={busy || disabled}>
      {busy ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {busyLabel}
        </>
      ) : (
        children
      )}
    </Button>
  );
}

export function LoginForm() {
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [name, setName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  // Checked by default: the session survives closing the browser.
  const [keepSignedIn, setKeepSignedIn] = useState(true);

  const contact = useConfigStore((s) => s.config.contact ?? '');
  const registrationOpen = useConfigStore((s) => s.config.registrationOpen);
  const { isLoading, error, login, register, clearError } = useAuthStore();

  const switchMode = (next: Mode) => {
    clearError();
    setLocalError(null);
    setPassword('');
    setPasswordConfirm('');
    setMode(next);
  };

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await login(email, password, keepSignedIn);
    } catch {
      // The store keeps the message and the form shows it as its alert; a toast on top would announce it twice.
    }
  };

  const createAccount = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (password !== passwordConfirm) return setLocalError('The passwords do not match');
    const problem = passwordProblem(password);
    if (problem) return setLocalError(problem);
    try {
      await register(email, password, passwordConfirm, name.trim());
      toastSuccess('Account created. Welcome to Drift.');
    } catch (err) {
      toastError(requestErrorMessage(err, 'Registration failed'));
    }
  };

  const suite = useSuiteInfo();
  // Under Yard there is no registration and no invitation: people come from Yard and nobody, the owner included, has a password sign-in.
  const managed = suite.managed;
  const { title, subtitle } = managed ? { title: 'Welcome back', subtitle: 'Sign in to your workspace with Yard.' } : TITLES[mode];
  const shownError = localError ?? error;

  // On a public name (Yard's gate) nobody is signed in and the only way in is Yard: go there once per tab. A refusal or
  // an error comes back to this page and must not loop; the button stays for a retry.
  const autoYard = managed && suite.public;
  useEffect(() => {
    if (!autoYard || sessionStorage.getItem(AUTO_KEY)) return;
    sessionStorage.setItem(AUTO_KEY, '1');
    startYardSignIn(suite.yardUrl, suite.clientId);
  }, [autoYard, suite.yardUrl, suite.clientId]);

  if (managed) {
    return (
      <DriftAuthShell title={title} subtitle={subtitle}>
        <div className="space-y-5" data-testid="managed-sign-in">
          <ContinueWithYard onClick={() => startYardSignIn(suite.yardUrl, suite.clientId)} hint="Signed in to Yard: one tap." />
        </div>
      </DriftAuthShell>
    );
  }

  return (
    <DriftAuthShell title={title} subtitle={subtitle}>
      {mode === 'sign-in' && (
        <form onSubmit={signIn} className="space-y-4">
          <FormError className="mb-4" message={shownError} />
          <AuthEmailInput value={email} onChange={setEmail} />
          <Input type="password" label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          <KeepSignedIn checked={keepSignedIn} onChange={setKeepSignedIn} />
          <Submit busy={isLoading} busyLabel="Signing in…" disabled={!email.trim() || !password}>
            Sign in
          </Submit>
          <AuthHint small>Forgot your password? Ask the person who runs this server to reset it.</AuthHint>
          {registrationOpen ? (
            <AuthHint>
              New here? <AuthLink onClick={() => switchMode('register')}>Create an account</AuthLink>
            </AuthHint>
          ) : null}
          <AuthHint>
            Joining a team? <AuthLink onClick={() => switchMode('invite')}>Ask for an invite</AuthLink>
          </AuthHint>
        </form>
      )}

      {mode === 'register' && registrationOpen && (
        <form onSubmit={createAccount} className="space-y-4">
          <FormError className="mb-4" message={shownError} />
          <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required autoFocus />
          <AuthEmailInput value={email} onChange={setEmail} />
          <Input type="password" label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          <Input type="password" label="Confirm password" value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)} autoComplete="new-password" required />
          <Submit busy={isLoading} busyLabel="Creating account…" disabled={!name.trim() || !email.trim() || !password || !passwordConfirm}>
            Create account
          </Submit>
          <AuthHint>
            Already have an account? <AuthLink onClick={() => switchMode('sign-in')}>Sign in</AuthLink>
          </AuthHint>
        </form>
      )}

      {mode === 'register' && !registrationOpen && (
        <div className="space-y-4 text-center text-sm text-[var(--ink-2)]">
          <p>This server is not accepting new accounts. Ask its administrator for one.</p>
          <AuthLink onClick={() => switchMode('sign-in')}>Back to sign in</AuthLink>
        </div>
      )}

      {mode === 'invite' && (
        <div className="space-y-4 text-sm text-[var(--ink-2)]" data-testid="invite-help">
          <p>
            {registrationOpen
              ? 'You can create an account on this server yourself. To join someone\'s workspace, ask its owner to add you by the e-mail address you sign up with.'
              : 'This server does not take sign-ups from the public. Ask the person who runs it for an account, then ask a workspace\'s owner to add you by your e-mail address.'}
          </p>
          {contact ? (
            <p>
              Contact:{' '}
              {/^[^\s@]+@[^\s@]+$/.test(contact) ? (
                <a href={`mailto:${contact}`} className="font-medium text-[var(--coral-ink)] hover:underline">
                  {contact}
                </a>
              ) : (
                <span className="font-medium text-[var(--ink)]">{contact}</span>
              )}
            </p>
          ) : null}
          <p className="text-center">
            <AuthLink onClick={() => switchMode('sign-in')}>Back to sign in</AuthLink>
          </p>
        </div>
      )}
    </DriftAuthShell>
  );
}
