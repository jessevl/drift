/**
 * @file FreeSpace.tsx
 * @description The "Free up space" group of Settings › Storage: what the trash holds and that it still counts, with Empty trash (asked first), and what is deleted for good but not cleared yet. Shown only when there is something in either.
 * Used by: StorageSettings.
 */
import { useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { Group, ROW_BUTTON, Row } from '@frameer/settings';
import { emptyTrash } from '@/api/itemsApi';
import type { StorageReport } from '@/api/storageApi';
import { formatBytes } from '@/lib/format';
import { useDeleteConfirmStore } from '@/stores/deleteConfirmStore';

interface FreeSpaceProps {
  workspaceId: string;
  report: StorageReport;
  /** The trash was emptied: the figures change now, and again when the space has come free. */
  onEmptied: () => void;
}

export function FreeSpace({ workspaceId, report, onEmptied }: FreeSpaceProps) {
  const [busy, setBusy] = useState(false);
  const { trash, clearing } = report;
  if (trash.count === 0 && clearing.bytes === 0) return null;

  const empty = () =>
    useDeleteConfirmStore.getState().requestDelete({
      count: 0,
      onConfirm: () => {
        setBusy(true);
        emptyTrash(workspaceId)
          .then(() => {
            toastSuccess('Trash emptied. The space comes free within minutes.');
            onEmptied();
          })
          .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not empty the trash'))
          .finally(() => setBusy(false));
      },
    });

  return (
    <Group
      title="Free up space"
      testId="storage-free"
      foot={
        <>
          {trash.count > 0 ? <p>Deleted items count towards your storage while they are in the trash: until you empty it, or for 30 days.</p> : null}
          {clearing.bytes > 0 ? <p>What is being cleared still counts for a moment. Files you deleted for good go within minutes, old versions within two days.</p> : null}
        </>
      }
    >
      {trash.count > 0 ? (
        <Row
          line="trash"
          label="In the trash"
          hint={`${trash.count.toLocaleString()} ${trash.count === 1 ? 'item' : 'items'}, still counts`}
          value={formatBytes(trash.bytes)}
          control={
            <button type="button" className={ROW_BUTTON} disabled={busy} onClick={empty}>
              Empty trash
            </button>
          }
          testId="free-trash"
        />
      ) : null}
      {clearing.bytes > 0 ? <Row line="database" label="Being cleared" hint="Comes free by itself" value={formatBytes(clearing.bytes)} testId="free-clearing" /> : null}
    </Group>
  );
}
