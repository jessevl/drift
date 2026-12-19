/**
 * @file AppPasswordsSettings.tsx
 * @description Settings › Phones and apps, on Frameer's settings kit: how many phones and app passwords there are and when one was last used (statistics tiles), link a phone (Add a phone), create a password for WebDAV clients (a row that opens in place; the secret is shown once, with the address and user name to enter), and both kinds as rows with when they were last used, Rename and Revoke.
 *
 * An app password is separate from the account password, so one device can be cut off without changing anything else.
 * A linked phone is the same kind of secret, kept by the phone app, which may also open a session (docs/api/devices.md).
 * The secret exists only in the creation response; after the person dismisses it, it cannot be shown again.
 * Used by: the settings page (Phones and apps).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { FIELD, Group, Row, SAVE_BUTTON, StatTile, StatTiles } from '@frameer/settings';
import { relativeTime } from '@/lib/format';
import { useUnsavedText } from '../unsavedText';
import { createAppPassword, listAppPasswords, renameAppPassword, revokeAppPassword, type AppPassword, type CreatedAppPassword } from '@/api/appPasswordsApi';
import { AddPhone } from './AddPhone';
import { AppPasswordRow } from './AppPasswordRow';
import { CopyField } from './CopyField';

function NewPassword({ created, address, onDone }: { created: CreatedAppPassword; address: string; onDone: () => void }) {
  return (
    <section aria-label="New app password" className="flex flex-col gap-3 px-3.5 py-3 max-sm:px-3">
      <p className="text-[13px] text-[var(--ink)]">
        Copy this password now for <strong>{created.name}</strong>. It is shown only once; if you lose it, revoke it and create another.
      </p>
      <CopyField label="Server address" value={address} />
      <CopyField label="User name" value={created.username} />
      <CopyField label="Password" value={created.password} />
      <div className="flex justify-end">
        <button type="button" className={SAVE_BUTTON} onClick={onDone}>
          I have copied it
        </button>
      </div>
    </section>
  );
}

/** The newest last use among the passwords, in words. */
function lastUse(passwords: readonly AppPassword[]): string {
  const latest = passwords.map((p) => p.lastUsed).filter(Boolean).sort().pop();
  return latest ? relativeTime(latest) : 'Never';
}

interface AppPasswordsSettingsProps {
  /** The open workspace; WebDAV addresses are per workspace. */
  workspaceId: string;
}

export function AppPasswordsSettings({ workspaceId }: AppPasswordsSettingsProps) {
  const [passwords, setPasswords] = useState<AppPassword[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedAppPassword | null>(null);
  const [creating, setCreating] = useState(false);
  const nameId = useId();
  useUnsavedText('app-password-name', creating && name.trim() !== '');

  const load = useCallback(async () => {
    try {
      setPasswords(await listAppPasswords());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    // The first fetch runs after mount; its result is the only state change here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const address = `${window.location.origin}/dav/${workspaceId}/`;

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      setCreated(await createAppPassword(trimmed));
      setName('');
      setCreating(false);
      await load();
    } catch {
      toastError('Could not create the app password.');
    } finally {
      setBusy(false);
    }
  };

  const rename = async (password: AppPassword, next: string) => {
    try {
      await renameAppPassword(password.id, next);
      await load();
    } catch {
      toastError(`Could not rename ${password.name}.`);
    }
  };

  const revoke = async (password: AppPassword) => {
    try {
      await revokeAppPassword(password.id);
      toastSuccess(`Revoked ${password.name}`);
      if (created?.id === password.id) setCreated(null);
      await load();
    } catch {
      toastError(`Could not revoke ${password.name}.`);
    }
  };

  const phones = passwords?.filter((p) => p.kind === 'device').length ?? 0;
  return (
    <div className="flex flex-col gap-6" data-testid="devices-settings">
      {passwords && passwords.length > 0 ? (
        <StatTiles label="Phones and apps in numbers">
          <StatTile line="smartphone" label="Phones" value={phones.toLocaleString()} hint="Linked to your account" testId="stat-phones" />
          <StatTile line="key" label="App passwords" value={(passwords.length - phones).toLocaleString()} hint="For WebDAV apps" testId="stat-passwords" />
          <StatTile line="recent" label="Last used" value={lastUse(passwords)} hint="Any of them" testId="stat-last-used" />
        </StatTiles>
      ) : null}

      <Group title="Phone" foot="Each device gets its own secret; revoking one leaves the others alone.">
        <AddPhone onList={setPasswords} />
      </Group>

      <Group title="Files over WebDAV" foot="Finder, Windows Explorer or rclone reach your files with an app password, not your own.">
        {created ? <NewPassword created={created} address={address} onDone={() => setCreated(null)} /> : null}
        <Row line="key" label="New app password" hint="For one app on one device" open={creating} onOpenChange={setCreating} testId="new-app-password">
          <form onSubmit={(event) => void create(event)} className="space-y-1" aria-label="New app password form">
            <label htmlFor={nameId} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
              Name
            </label>
            <div className="flex items-center gap-2 max-sm:flex-col max-sm:items-stretch">
              <input id={nameId} className={FIELD} placeholder="MacBook Finder" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
              <button type="submit" className={SAVE_BUTTON} disabled={!name.trim() || busy}>
                Create password
              </button>
            </div>
          </form>
        </Row>
      </Group>

      <Group title="Devices and app passwords" testId="app-passwords">
        {failed ? <Row line="alert" label="Could not load your app passwords." /> : null}
        {passwords && passwords.length === 0 ? <Row line="key" label="No app passwords yet." /> : null}
        {passwords === null && !failed ? <Row line="loader" label="Loading…" /> : null}
        {passwords?.map((password) => <AppPasswordRow key={password.id} password={password} onRename={rename} onRevoke={(row) => void revoke(row)} />)}
      </Group>
    </div>
  );
}
