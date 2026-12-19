/**
 * @file WorkspaceDangerZone.tsx
 * @description Settings › Members, Danger zone, for the owner: hand the workspace to one of its admins, and delete it after typing its name, as danger rows of Frameer's settings kit that open in place to say what happens and to confirm.
 * Used by: MembersSettings.
 *
 * A personal workspace shows neither: it cannot be handed on, and it is deleted with the account (Settings › Sign-in and security).
 * Deleting removes every item, row, link and membership of the workspace; the stored bytes of files nothing else uses
 * are released to the server's garbage collection. Members see the workspace disappear the next time it is listed.
 */
import { useId, useState } from 'react';
import { Select, toastError, toastSuccess } from '@frameer/components';
import { DangerConfirm, DangerRow, DangerZone, FIELD } from '@frameer/settings';
import { deleteWorkspace, transferWorkspace } from '@/api/accountApi';
import type { Member } from '@/api/membersApi';
import { requestErrorMessage } from '@/stores/authStore';
import { useWorkspaceStore, type WorkspaceWithRole } from '@/stores/workspaceStore';

interface Props {
  workspace: WorkspaceWithRole;
  members: Member[];
  /** Reloads the member list after ownership moved. */
  onTransferred: () => void;
}

export function WorkspaceDangerZone({ workspace, members, onTransferred }: Props) {
  const fetchWorkspaces = useWorkspaceStore((s) => s.fetchWorkspaces);
  const admins = members.filter((m) => m.role === 'admin');
  const [target, setTarget] = useState('');
  const [openTransfer, setOpenTransfer] = useState(false);
  const [openDelete, setOpenDelete] = useState(false);
  const nameId = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const newOwner = admins.find((m) => m.user === target);

  if (workspace.role !== 'owner' || workspace.isPersonal) return null;

  const transfer = async () => {
    if (!newOwner || busy) return;
    setBusy(true);
    try {
      await transferWorkspace(workspace.id, newOwner.user);
      toastSuccess(`${newOwner.name || newOwner.email} is the owner now`);
      setOpenTransfer(false);
      setTarget('');
      await fetchWorkspaces();
      onTransferred();
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not hand over the workspace'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (typed.trim() !== workspace.name || busy) return;
    setBusy(true);
    try {
      await deleteWorkspace(workspace.id, typed);
      toastSuccess(`Workspace "${workspace.name}" deleted`);
      setOpenDelete(false);
      setTyped('');
      // The store opens the first workspace that is left (the personal one at worst).
      await fetchWorkspaces();
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not delete the workspace'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DangerZone testId="workspace-danger-zone">
      <DangerRow line="crown" label="Transfer ownership" hint="Only an admin can become the owner" open={openTransfer} onOpenChange={setOpenTransfer}>
        {admins.length === 0 ? (
          <p className="text-[13px] text-[var(--ink-2)]">Make someone an admin first, then you can hand the workspace to them.</p>
        ) : (
          <DangerConfirm
            consequence={`${newOwner ? newOwner.name || newOwner.email : 'The admin you choose'} becomes the owner of “${workspace.name}” and you become an admin. Only the owner can delete the workspace or manage its members.`}
            confirmLabel="Transfer"
            busy={busy}
            disabled={!newOwner}
            onConfirm={() => void transfer()}
          >
            <Select aria-label="New owner" value={target} onChange={setTarget} fullWidth placeholder="Choose an admin" options={admins.map((m) => ({ value: m.user, label: m.name || m.email }))} />
          </DangerConfirm>
        )}
      </DangerRow>
      <DangerRow
        line="trash"
        label="Delete this workspace"
        hint="For everyone who belongs to it"
        open={openDelete}
        onOpenChange={(next) => {
          setOpenDelete(next);
          if (!next) setTyped('');
        }}
      >
        <DangerConfirm
          consequence={`Every page, task, file, link and membership in “${workspace.name}” is removed for everyone. This cannot be undone. Type the workspace's name to confirm.`}
          confirmLabel="Delete workspace"
          busyLabel="Deleting…"
          busy={busy}
          disabled={typed.trim() !== workspace.name}
          onConfirm={() => void remove()}
        >
          <label htmlFor={nameId} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
            Workspace name
          </label>
          <input id={nameId} className={FIELD} value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={workspace.name} autoComplete="off" />
        </DangerConfirm>
      </DangerRow>
    </DangerZone>
  );
}
