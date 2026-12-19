/**
 * @file SignInSettings.tsx
 * @description Settings › Sign-in and security, as Harbour's: who is signed in with Sign out, the password (a row that opens in place to the current and new password with Save), and under Yard a locked row for what Yard keeps (two-step sign-in, and the password for everyone but the owner); then the Danger zone with Delete account (not under Yard). Frameer's settings kit.
 * Ported from planneer@a73f6b2:frontend/src/components/settings/sections/AccountSettings.tsx (the password part)
 *
 * The rail's gear opens Settings directly, so who is signed in and Sign out are here.
 * Used by: the settings page.
 */
import { useId, useState, type FormEvent } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { DangerZone, FIELD, Group, ROW_BUTTON, Row, SAVE_BUTTON } from '@frameer/settings';
import { useSuiteInfo, useSuiteMe } from '@/stores/suiteStore';
import { passwordProblem } from '@/lib/passwordRules';
import { signOut } from '@/app/shell/signOut';
import { requestErrorMessage, useAuthStore } from '@/stores/authStore';
import { DeleteAccountSection } from '../DeleteAccountSection';
import { useUnsavedText } from '../unsavedText';

function Field({ label, value, onChange, autoComplete }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
        {label}
      </label>
      <input id={id} type="password" className={FIELD} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} />
    </div>
  );
}

function PasswordRow() {
  const changePassword = useAuthStore((s) => s.changePassword);
  const [open, setOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  useUnsavedText('sign-in-password', open && (oldPassword !== '' || password !== '' || confirm !== ''));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (oldPassword === '') return toastError('Enter your current password');
    const problem = passwordProblem(password, 'The new password');
    if (problem) return toastError(problem);
    if (password !== confirm) return toastError('The new passwords do not match');
    setBusy(true);
    try {
      await changePassword(oldPassword, password, confirm);
      toastSuccess('Password updated');
      setOldPassword('');
      setPassword('');
      setConfirm('');
      setOpen(false);
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not change the password'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Row line="key" label="Password" value="Change" open={open} onOpenChange={setOpen} name="Change password" testId="password-row">
      <form className="space-y-2.5" onSubmit={(event) => void save(event)} aria-label="Change password">
        <Field label="Current password" value={oldPassword} onChange={setOldPassword} autoComplete="current-password" />
        <Field label="New password" value={password} onChange={setPassword} autoComplete="new-password" />
        <Field label="Repeat the new password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        <div className="flex justify-end">
          <button type="submit" className={SAVE_BUTTON} disabled={busy}>
            {busy ? 'Updating…' : 'Update password'}
          </button>
        </div>
      </form>
    </Row>
  );
}

export function SignInSettings() {
  const user = useAuthStore((s) => s.user);
  const suite = useSuiteInfo();
  const me = useSuiteMe();
  const yardAccount = `${suite.yardUrl}/account`;
  return (
    <div className="space-y-6" data-testid="sign-in-settings">
      <Group title="Signed in">
        <Row
          line="user"
          label="Signed in as"
          value={<span data-testid="signed-in-as">{user?.email}</span>}
          control={
            <button type="button" className={ROW_BUTTON} onClick={() => void signOut()}>
              Sign out
            </button>
          }
        />
        {suite.managed && !me.owner ? null : <PasswordRow />}
        {suite.managed ? <Row line="shield" label={me.owner ? 'Two-step sign-in' : 'Password and two-step'} hint="Change in Yard" value="In Yard" href={yardAccount} external testId="locked-row" /> : null}
      </Group>
      {suite.managed ? null : (
        <DangerZone>
          <DeleteAccountSection />
        </DangerZone>
      )}
    </div>
  );
}
