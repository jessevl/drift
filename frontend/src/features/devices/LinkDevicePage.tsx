/**
 * @file LinkDevicePage.tsx
 * @description `/link-device`: the confirmation screen of the browser hand-off. The phone app opens it with a challenge; the person (already signed in, here or through Yard) sees the device name, the account it will be linked to and what that means, and presses Link or Cancel. Only the click makes a grant (bound to the challenge) and sends the browser to `drift://link?server=...&code=...`; Cancel sends `drift://link?error=cancelled`. A request that is not exactly the phone app's is refused without any redirect, and the page does nothing inside a frame.
 * Used by: routes/link-device.tsx.
 */
import { useMemo, useState } from 'react';
import { Button } from '@frameer/components';
import { createDeviceGrant } from '@/api/devicesApi';
import { LINK_CANCELLED, linkUrl } from '@/lib/deviceLink';
import { requestErrorMessage, useAuthStore } from '@/stores/authStore';
import { DriftAuthShell } from '@/features/auth/DriftAuthShell';
import { leaveTo } from './navigate';
import { readLinkRequest } from './linkRequest';

function Refusal({ reason }: { reason: string }) {
  return (
    <DriftAuthShell title="This link cannot be used">
      <div className="space-y-4">
        <p role="alert" className="text-sm text-[var(--ink-2)]">{reason}</p>
        <a href="/" className="text-sm font-medium text-[var(--coral-ink)] underline">Open Drift</a>
      </div>
    </DriftAuthShell>
  );
}

export function LinkDevicePage() {
  const request = useMemo(() => readLinkRequest(window.location.search), []);
  const user = useAuthStore((s) => s.user);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (window.top !== window.self) return <Refusal reason="This page cannot be shown inside another page." />;
  if (!request.ok) return <Refusal reason={request.reason} />;

  const link = async () => {
    if (busy || opened) return;
    setBusy(true);
    setError(null);
    try {
      const grant = await createDeviceGrant({ name: request.name, challenge: request.challenge });
      const url = linkUrl(grant.server, grant.code);
      setOpened(url);
      leaveTo(url);
    } catch (err) {
      setError(requestErrorMessage(err, 'Could not link the phone'));
    } finally {
      setBusy(false);
    }
  };

  if (opened) {
    return (
      <DriftAuthShell title="Back to your phone">
        <div className="space-y-4">
          <p role="status" className="text-sm text-[var(--ink-2)]">Opening Drift on your phone. If nothing happens, open it yourself:</p>
          <Button type="button" variant="primary" size="md" className="w-full" onClick={() => leaveTo(opened)}>Open Drift on the phone</Button>
        </div>
      </DriftAuthShell>
    );
  }

  return (
    <DriftAuthShell title="Link this phone?" subtitle="A phone is asking to connect to your Drift.">
      <div className="space-y-4">
        <dl className="space-y-2 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper-2)] p-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-[var(--ink-2)]">Device</dt>
            <dd className="min-w-0 truncate font-medium text-[var(--ink)]" title={request.name}>{request.name}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[var(--ink-2)]">Account</dt>
            <dd className="min-w-0 truncate font-medium text-[var(--ink)]">{user ? `${user.name || user.email} (${user.email})` : ''}</dd>
          </div>
        </dl>
        <p className="text-sm text-[var(--ink)]">
          The phone gets full access to this account&rsquo;s Drift: every file, page and photo you can open. Only link a phone that is yours. You can remove it any time in Settings, under Security.
        </p>
        {error ? <p role="alert" className="text-sm text-[var(--coral-ink)]">{error}</p> : null}
        <div className="flex gap-3">
          <Button type="button" variant="primary" size="md" className="flex-1" disabled={busy} onClick={() => void link()}>Link</Button>
          <Button type="button" variant="ghost" size="md" className="flex-1" disabled={busy} onClick={() => leaveTo(LINK_CANCELLED)}>Cancel</Button>
        </div>
      </div>
    </DriftAuthShell>
  );
}
