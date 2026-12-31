/**
 * @file ConfirmDeleteModal.tsx
 * @description The confirmation for deleting for good: emptying the trash, or deleting items from it. Deleting to the trash needs no question (it shows an Undo toast).
 * Ported from planneer@a73f6b2:frontend/src/components/common/ConfirmDeleteModal.tsx
 *
 * Rendered once, by the item overlay host. A delete always takes the subtree.
 * Used by: the trash view, through `deleteConfirmStore`.
 */
import { Modal, ModalFooter, Text } from '@frameer/components';
import { useDeleteConfirmStore } from '@/stores/deleteConfirmStore';

export function ConfirmDeleteModal() {
  const { isOpen, count, name, confirm, cancel } = useDeleteConfirmStore();
  const emptying = count === 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={cancel}
      title={emptying ? 'Empty the trash?' : count === 1 && name ? `Delete “${name}” forever?` : count > 1 ? `Delete ${count} items forever?` : 'Delete forever?'}
      size="sm"
      mobileFullScreen={false}
      footer={<ModalFooter onCancel={cancel} cancelLabel="Cancel" onDelete={confirm} deleteLabel={emptying ? 'Empty trash' : 'Delete forever'} />}
    >
      <Text>{emptying ? 'Everything in the trash will be deleted for good.' : count === 1 ? 'It will be deleted for good.' : `These ${count} items will be deleted for good.`}</Text>
      <Text className="mt-2 text-sm text-[var(--ink-2)]">This cannot be undone. The space comes free within minutes.</Text>
    </Modal>
  );
}
