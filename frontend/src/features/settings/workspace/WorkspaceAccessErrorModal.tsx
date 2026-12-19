/**
 * @file WorkspaceAccessErrorModal.tsx
 * @description The prompt shown when the open workspace is no longer available to the user: they were removed from it, or it was deleted.
 * Ported from planneer@a73f6b2:frontend/src/components/workspace/WorkspaceAccessErrorModal.tsx
 *
 * Used by: the root route.
 */
import { AlertTriangle } from '@/items/icons/lucide';
import { Modal, ModalFooter } from '@frameer/components';
import type { AccessLostReason } from '@/app/hooks/useWorkspaceAccess';

interface WorkspaceAccessErrorModalProps {
  isOpen: boolean;
  reason: AccessLostReason;
  /** Open another workspace the user can still reach. */
  onSwitchWorkspace: () => void;
}

const MESSAGES: Record<AccessLostReason, { message: string; detail: string }> = {
  removed: {
    message: 'You were removed from this workspace.',
    detail: 'Ask the workspace owner if you think this was a mistake.',
  },
  deleted: {
    message: 'This workspace was deleted.',
    detail: 'Everything in it has been removed.',
  },
};

export function WorkspaceAccessErrorModal({ isOpen, reason, onSwitchWorkspace }: WorkspaceAccessErrorModalProps) {
  const { message, detail } = MESSAGES[reason];
  return (
    <Modal
      isOpen={isOpen}
      onClose={onSwitchWorkspace}
      title="Workspace unavailable"
      size="sm"
      showCloseButton={false}
      footer={<ModalFooter onSubmit={onSwitchWorkspace} submitLabel="Open another workspace" />}
    >
      <div className="py-4 text-center">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-[var(--color-danger-bg)]">
          <AlertTriangle className="h-8 w-8 text-[var(--color-danger-fg)]" aria-hidden="true" />
        </div>
        <p className="mb-2 text-[var(--ink-2)]">{message}</p>
        <p className="text-sm text-[var(--ink-2)]">{detail}</p>
      </div>
    </Modal>
  );
}
