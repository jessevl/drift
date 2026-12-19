/**
 * @file ConfirmEmailChangePage.tsx
 * @description The page behind the link in the "change your e-mail address" message: asks for the password and confirms the new address.
 * Ported from planneer@a73f6b2:frontend/src/routes/confirm-email-change.tsx
 * Used by: routes/confirm-email-change.tsx.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { CheckCircle2, Loader2, Mail } from '@/items/icons/lucide';
import { Button, Input, toastError } from '@frameer/components';
import { FormError } from '@frameer/shell/AuthShell';
import { DriftAuthShell } from './DriftAuthShell';
import { readLinkToken } from './linkToken';
import { useAuthStore } from '@/stores/authStore';

export function ConfirmEmailChangePage() {
  const navigate = useNavigate();
  const { confirmEmailChange, isLoading, error, clearError } = useAuthStore();
  const [token] = useState(() => readLinkToken());
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) {
      toastError('This confirmation link is invalid or incomplete');
      void navigate({ to: '/' });
    }
    return clearError;
  }, [token, navigate, clearError]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    try {
      await confirmEmailChange(token, password);
      setDone(true);
    } catch {
      // The store holds the message and the form shows it.
    }
  };

  if (done) {
    return (
      <DriftAuthShell title="E-mail address changed" subtitle="Sign in again with your new address.">
        <div className="flex flex-col items-center gap-4">
          <CheckCircle2 className="h-12 w-12 text-[var(--color-success-fg)]" aria-hidden="true" />
          <Button variant="primary" className="w-full" onClick={() => void navigate({ to: '/' })}>
            Go to sign in
          </Button>
        </div>
      </DriftAuthShell>
    );
  }

  return (
    <DriftAuthShell title="Confirm your new e-mail address" subtitle="Enter your password to finish the change.">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <FormError className="mb-4" message={error} />
        <Input type="password" label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required autoFocus />
        <Button type="submit" variant="primary" size="md" className="w-full" disabled={isLoading || !password}>
          {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Mail className="h-4 w-4" aria-hidden="true" />}
          Confirm
        </Button>
      </form>
    </DriftAuthShell>
  );
}
