/**
 * @file VersionConfirmModal.tsx
 * @description The question the history asks before deleting a version. (Restoring does not ask: it saves the current page as a version first and the toast offers Undo, see restoreWithUndo.)
 * Used by: PageVersionsTab.
 */
import { useState } from 'react';
import { Modal, ModalFooter, Text } from '@frameer/components';

interface ConfirmProps {
  title: string;
  message: string;
  detail?: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function VersionConfirmModal({ title, message, detail, confirmLabel, danger = false, onConfirm, onClose }: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      onClose();
    }
  };
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      size="sm"
      mobileFullScreen={false}
      footer={
        <ModalFooter
          onCancel={onClose}
          cancelLabel="Cancel"
          {...(danger ? { onDelete: () => void run(), deleteLabel: confirmLabel } : { onSubmit: () => void run(), submitLabel: confirmLabel })}
          isSubmitting={busy}
        />
      }
    >
      <Text>{message}</Text>
      {detail ? <Text className="mt-2 text-sm text-[var(--ink-2)]">{detail}</Text> : null}
    </Modal>
  );
}
