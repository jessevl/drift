/**
 * @file ClaimPage.tsx
 * @description The page behind the setup link Yard hands over (and, with createOwner, the owner link a standalone server prints at start, which also asks for name and address): the first user and their workspace already exist, so the person sees "Welcome, Jelle" with their address, chooses a password and is signed in (under Yard there is no password to choose: one button opens Drift). A link that is unknown, used or expired gets a calm message instead.
 * Used by: routes/claim.$token.tsx.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Lock } from '@/items/icons/lucide';
import { Button, Input } from '@frameer/components';
import { acceptClaim, getClaim, isClaimGone, type ClaimInfo } from '@/api/claimApi';
import { requestErrorMessage } from '@/stores/authStore';
import { FormError } from '@frameer/shell/AuthShell';
import { MAX_PASSWORD_BYTES, MIN_PASSWORD, passwordProblem } from '@/lib/passwordRules';
import { DriftAuthShell } from './DriftAuthShell';


type Lookup = { status: 'loading' } | { status: 'found'; claim: ClaimInfo } | { status: 'gone' } | { status: 'failed'; message: string };

export function ClaimPage({ token }: { token: string }) {
  const [lookup, setLookup] = useState<Lookup>({ status: 'loading' });
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getClaim(token)
      .then((claim) => !cancelled && setLookup({ status: 'found', claim }))
      .catch((err: unknown) => {
        // 404 is the server's answer for unknown, used and expired alike.
        if (!cancelled) setLookup(isClaimGone(err) ? { status: 'gone' } : { status: 'failed', message: requestErrorMessage(err, 'Drift did not answer.') });
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const managed = lookup.status === 'found' && lookup.claim.managed;
    const problem = managed ? null : passwordProblem(password);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await acceptClaim(token, managed ? undefined : password, lookup.status === 'found' && lookup.claim.createOwner ? { email: email.trim(), name: name.trim() } : undefined);
      // A fresh start at the root: the session is stored, and the link (a secret) leaves the address bar and history.
      window.location.replace('/');
    } catch (err) {
      setError(requestErrorMessage(err, 'Could not finish setting up'));
      setBusy(false);
    }
  };

  if (lookup.status === 'loading') {
    return (
      <DriftAuthShell title="One moment">
        <p role="status" className="text-sm text-[var(--ink-2)]">
          Opening your setup link…
        </p>
      </DriftAuthShell>
    );
  }
  if (lookup.status === 'gone') {
    return (
      <DriftAuthShell title="This link has done its job" subtitle="It may have been used already, or it has expired.">
        <p className="text-sm text-[var(--ink-2)]">If Drift is already set up, sign in instead. If you forgot the password, ask the person who runs this server to reset it.</p>
        <a className="mt-4 inline-block text-sm text-[var(--ink)] underline" href="/">
          Go to sign in
        </a>
      </DriftAuthShell>
    );
  }
  if (lookup.status === 'failed') {
    return (
      <DriftAuthShell title="Drift did not answer" subtitle="Check that you are online, then try the link again.">
        <p className="text-sm text-[var(--ink-2)]">{lookup.message}</p>
      </DriftAuthShell>
    );
  }

  const { claim } = lookup;
  const createOwner = claim.createOwner;
  const managed = claim.managed && !createOwner;
  return (
    <DriftAuthShell
      title={createOwner ? 'Welcome to Drift.' : `Welcome, ${claim.name}.`}
      subtitle={createOwner ? 'Create the owner of this server: your address and a password.' : claim.householdName ? `${claim.householdName} is ready. ${managed ? 'You sign in with Yard from now on.' : 'Choose a password to finish.'}` : `Drift is ready. ${managed ? 'You sign in with Yard from now on.' : 'Choose a password to finish.'}`}
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4" aria-label="Finish setting up">
        {createOwner ? (
          <>
            <Input type="text" label="Name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" autoFocus />
            <Input type="email" label="Email address" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
          </>
        ) : (
          <Input type="email" label="Email address" value={claim.email} readOnly autoComplete="username" />
        )}
        <FormError className="mb-4" message={error} />
        {!managed && (
          <>
            <Input type="password" label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required autoFocus={!createOwner} />
            <p className="text-xs text-[var(--ink-2)]">{MIN_PASSWORD} characters to {MAX_PASSWORD_BYTES} bytes.</p>
          </>
        )}
        <Button type="submit" variant="primary" size="md" className="w-full" disabled={busy || (!managed && !password) || (createOwner && !email.trim())}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : managed ? null : <Lock className="h-4 w-4" aria-hidden="true" />}
          Open Drift
        </Button>
      </form>
    </DriftAuthShell>
  );
}
