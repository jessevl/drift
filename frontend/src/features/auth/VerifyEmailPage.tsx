/**
 * @file VerifyEmailPage.tsx
 * @description The page behind the link in the verification e-mail: confirms the address.
 * Ported from planneer@a73f6b2:frontend/src/routes/verify-email.tsx
 * Used by: routes/verify-email.tsx.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Spinner } from '@frameer/components/ui/Spinner';
import { CheckCircle2, XCircle } from '@/items/icons/lucide';
import { Button } from '@frameer/components';
import { DriftAuthShell } from './DriftAuthShell';
import { readLinkToken } from './linkToken';
import { useAuthStore } from '@/stores/authStore';

type Status = 'verifying' | 'success' | 'error';

export function VerifyEmailPage() {
  const navigate = useNavigate();
  const confirmVerification = useAuthStore((s) => s.confirmVerification);
  const error = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);
  const [token] = useState(() => readLinkToken());
  // Without a token there is nothing to verify; otherwise the result of the request decides.
  const [result, setResult] = useState<'success' | 'error' | null>(null);
  const status: Status = !token ? 'error' : (result ?? 'verifying');

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    confirmVerification(token).then(
      () => !cancelled && setResult('success'),
      () => !cancelled && setResult('error'),
    );
    return () => {
      cancelled = true;
      clearError();
    };
  }, [token, confirmVerification, clearError]);

  return (
    <DriftAuthShell
      title={status === 'verifying' ? 'Verifying your e-mail…' : status === 'success' ? 'E-mail verified' : 'Verification failed'}
      subtitle={status === 'error' ? (error ?? 'The link is invalid or has expired.') : undefined}
    >
      <div className="flex flex-col items-center gap-4">
        {status === 'verifying' && <Spinner size={40} label="Verifying" />}
        {status === 'success' && <CheckCircle2 className="h-12 w-12 text-[var(--color-success-fg)]" aria-hidden="true" />}
        {status === 'error' && <XCircle className="h-12 w-12 text-[var(--color-danger-fg)]" aria-hidden="true" />}
        {status !== 'verifying' && (
          <Button variant={status === 'success' ? 'primary' : 'secondary'} className="w-full" onClick={() => void navigate({ to: '/' })}>
            {status === 'success' ? 'Open Drift' : 'Back to sign in'}
          </Button>
        )}
      </div>
    </DriftAuthShell>
  );
}
