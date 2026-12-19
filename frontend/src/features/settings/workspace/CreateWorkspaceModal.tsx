/**
 * @file CreateWorkspaceModal.tsx
 * @description Asks for a name and creates a workspace, which then becomes the open one.
 * Ported from planneer@a73f6b2:frontend/src/components/workspace/CreateWorkspaceModal.tsx
 *
 * Workspaces have a name only (the avatar is derived
 * from it). Used by: WorkspaceSwitcher.
 */
import { useState, type FormEvent } from 'react';
import { Input, Modal, ModalFooter, toastError, toastSuccess } from '@frameer/components';
import { requestErrorMessage } from '@/stores/authStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

interface CreateWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const NAME_MAX = 100;

export function CreateWorkspaceModal({ isOpen, onClose }: CreateWorkspaceModalProps) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const createWorkspace = useWorkspaceStore((s) => s.createWorkspace);
  const setCurrentWorkspace = useWorkspaceStore((s) => s.setCurrentWorkspace);

  const close = () => {
    setName('');
    onClose();
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const workspace = await createWorkspace(trimmed);
      setCurrentWorkspace(workspace.id);
      toastSuccess(`Workspace "${workspace.name}" created`);
      close();
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not create the workspace'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="New workspace"
      size="sm"
      footer={<ModalFooter onCancel={close} onSubmit={() => void submit()} submitLabel="Create" submitDisabled={!name.trim()} isSubmitting={busy} />}
    >
      <form onSubmit={(e) => void submit(e)}>
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={NAME_MAX} placeholder="Team, Family, Side project" autoFocus required />
      </form>
    </Modal>
  );
}
