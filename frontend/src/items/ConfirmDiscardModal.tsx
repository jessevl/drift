/**
 * @file ConfirmDiscardModal.tsx
 * @description The question asked before unsaved changes are thrown away: Cancel (stay) or Discard.
 * Ported from planneer@a73f6b2:frontend/src/components/common/ConfirmDiscardModal.tsx
 *
 * One dialog for every size: Frameer's `Modal` already becomes a sheet on phones.
 * Used by: the navigation blocker.
 */
import { Modal, ModalFooter, Text } from '@frameer/components';

interface ConfirmDiscardModalProps {
  open: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  message?: string;
}

export function ConfirmDiscardModal({ open, onCancel, onDiscard, message }: ConfirmDiscardModalProps) {
  return (
    <Modal
      isOpen={open}
      onClose={onCancel}
      title="Leave without saving?"
      size="sm"
      mobileFullScreen={false}
      footer={<ModalFooter onCancel={onCancel} cancelLabel="Stay" onDelete={onDiscard} deleteLabel="Discard changes" />}
    >
      <Text>{message ?? 'You have unsaved changes. If you leave now they will be lost.'}</Text>
    </Modal>
  );
}
