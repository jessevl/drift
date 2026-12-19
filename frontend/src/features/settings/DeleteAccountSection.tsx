/**
 * @file DeleteAccountSection.tsx
 * @description Settings › Sign-in and security, Danger zone: delete the account after entering the password again, a danger row of Frameer's settings kit that opens in place.
 * Used by: SignInSettings.
 *
 * Workspaces that only this person belongs to are deleted with the account; memberships elsewhere end. A workspace
 * shared with other people blocks the deletion: the server names it (409) and this section lists it, so the person can
 * hand it to an admin or delete it in Settings › Members first.
 */
import { useId, useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { DangerConfirm, DangerRow, FIELD } from '@frameer/settings';
import { deleteAccount, sharedWorkspacesOf, type SharedWorkspace } from '@/api/accountApi';
import { signOut } from '@/app/shell/signOut';
import { requestErrorMessage } from '@/stores/authStore';

export function DeleteAccountSection() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [blocking, setBlocking] = useState<SharedWorkspace[]>([]);

  const id = useId();
  const submit = async () => {
    if (password === '' || busy) return;
    setBusy(true);
    setBlocking([]);
    try {
      await deleteAccount(password);
      toastSuccess('Your account was deleted');
      await signOut(); // clears the copies of the deleted data on this device too
    } catch (error) {
      const shared = sharedWorkspacesOf(error);
      if (shared.length > 0) setBlocking(shared);
      else toastError(requestErrorMessage(error, 'Could not delete the account'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DangerRow line="trash" label="Delete account" hint="Removes your account and the workspaces only you belong to" testId="delete-account-row">
      <DangerConfirm
        consequence="Your personal workspace and every workspace you are the only member of are deleted with all their pages, tasks and files. You leave the workspaces you share with others. This cannot be undone."
        confirmLabel="Delete my account"
        busyLabel="Deleting…"
        busy={busy}
        disabled={password === ''}
        onConfirm={() => void submit()}
        testId="delete-account"
        after={
          blocking.length > 0 ? (
            <div role="alert" className="space-y-1.5 text-[13px]">
              <p className="text-[var(--hue-red-ink)]">Hand over or delete the workspaces you share with other people first (Settings › Members).</p>
              <ul aria-label="Workspaces to hand over or delete" className="space-y-1 text-[var(--ink)]">
                {blocking.map((workspace) => (
                  <li key={workspace.id}>
                    {workspace.name} <span className="text-[var(--ink-2)]">· {workspace.others === 1 ? '1 other member' : `${workspace.others} other members`}{workspace.personal ? ', personal: remove them to continue' : ''}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null
        }
      >
        <label htmlFor={id} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
          Your password
        </label>
        <input id={id} type="password" className={FIELD} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
      </DangerConfirm>
    </DangerRow>
  );
}
