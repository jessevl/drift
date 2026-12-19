/**
 * @file ImportFromDrive.tsx
 * @description "Turn into a base…" on a spreadsheet or CSV file of the Drive: reads the file's bytes and opens the import wizard with it, for a new base in the file's folder; the new base opens when the rows are in.
 * Used by: ItemOverlays (a lazy chunk), when the import request store holds a file.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { toastError } from '@frameer/components';
import { fetchItemBytes } from '@/api/downloadApi';
import { useImportRequestStore } from '@/stores/importRequestStore';
import { ImportWizard } from './ImportWizard';

export function ImportFromDrive() {
  const request = useImportRequestStore((s) => s.request);
  const close = useImportRequestStore((s) => s.close);
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<{ itemId: string; bytes: ArrayBuffer } | null>(null);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const itemId = request.itemId;
    fetchItemBytes(itemId, controller.signal)
      .then((bytes) => setLoaded({ itemId, bytes }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        toastError(error instanceof Error ? error.message : 'The file could not be read');
        close();
      });
    return () => controller.abort();
  }, [request, close]);

  if (!request || loaded?.itemId !== request.itemId) return null;
  return <ImportWizard key={request.itemId} target={{ parent: request.parent }} initialFile={{ name: request.name, bytes: loaded.bytes, sheet: request.sheet }} onClose={close} onImported={(id) => void navigate({ to: '/i/$id', params: { id } })} />;
}
