/**
 * @file ShareFrame.tsx
 * @description The chrome shared by the public pages: the page with the Drift wordmark on top, a centered card for messages ("no longer available", the password form, failures), and the coral and outlined buttons.
 * Used by: the share page, the file request page and the public form page.
 */
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { DriftMark } from '@/app/DriftMark';
import { PRIMARY } from './buttons';

/** The Drift mark and name. */
export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <DriftMark size={28} />
      <span className="text-[17px] font-semibold tracking-tight text-[var(--ink)]">Drift</span>
    </span>
  );
}

interface FrameProps {
  children: ReactNode;
  /** Controls on the right of the header. */
  actions?: ReactNode;
  wide?: boolean;
}

/** The page: header with the wordmark, then the content. */
export function ShareFrame({ children, actions, wide = true }: FrameProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--canvas)] text-[var(--ink)]">
      <header className="flex items-center gap-3 px-4 py-3 md:px-6">
        <Wordmark />
        <div className="flex-1" />
        {actions}
      </header>
      <main className={`mx-auto w-full flex-1 px-4 pb-10 md:px-6 ${wide ? 'max-w-[1100px]' : 'max-w-[640px]'}`}>{children}</main>
      <footer className="px-4 pb-6 text-center text-xs text-[var(--ink-2)]">Shared with Drift</footer>
    </div>
  );
}

/** A message card: a title, a line of explanation, and optionally controls. */
export function MessageCard({ title, children, testId }: { title: string; children?: ReactNode; testId?: string }) {
  return (
    <div role="status" data-testid={testId} className="mx-auto mt-16 max-w-[420px] rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--paper)] p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold text-[var(--ink)]">{title}</h1>
      {children ? <div className="mt-2 text-sm text-[var(--ink-2)]">{children}</div> : null}
    </div>
  );
}

/** The password form of a protected link. */
export function PasswordGate({ onSubmit }: { onSubmit: (password: string) => Promise<string | null> }) {
  const id = useId();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(await onSubmit(password));
    setBusy(false);
  };

  return (
    <form onSubmit={(event) => void submit(event)} data-testid="password-gate" className="mx-auto mt-16 max-w-[420px] rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--paper)] p-8 shadow-sm">
      <h1 className="text-xl font-semibold text-[var(--ink)]">This link is protected</h1>
      <p className="mt-1 text-sm text-[var(--ink-2)]">Enter the password you were given to open it.</p>
      <label htmlFor={id} className="mt-5 block text-sm font-medium text-[var(--ink)]">
        Password
      </label>
      <input
        id={id}
        type="password"
        autoComplete="current-password"
        autoFocus
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        aria-invalid={error !== null}
        className="mt-1.5 h-[46px] w-full rounded-xl border border-[var(--line-2)] bg-[var(--paper)] px-4 text-base text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      />
      {error ? (
        <p role="alert" className="mt-2 text-sm text-[var(--coral-ink)]">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy || password === ''} className={`${PRIMARY} mt-5 w-full`}>
        Open
      </button>
    </form>
  );
}
