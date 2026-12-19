/**
 * @file DeviceStorage.tsx
 * @description The "On this device" group of Settings › Storage, rows of Frameer's settings kit: whether this device is in step with the server (up to date, syncing, changes waiting or offline, when it last synced, and Sync now), how many files are kept for offline use and their size, what the browser stores for Drift (its own estimate), the progress of a running download, and Remove downloads.
 * Based on planneer@a73f6b2:frontend/src/components/layout/StorageSettings.tsx (the offline-cache sections)
 *
 * Used by: StorageSettings.
 */
import { useEffect, useState } from 'react';
import { toastSuccess } from '@frameer/components';
import { Group, Note, ROW_BUTTON, Row, StatusRow } from '@frameer/settings';
import { useSyncStore } from '@/stores/syncStore';
import { formatBytes, relativeTime } from '@/lib/format';
import { useOfflineStore } from '@/stores/offlineStore';

/** The browser's estimate of what this origin stores (files, caches, databases), or null when it cannot say. */
function useOriginUsage(refreshKey: unknown): number | null {
  const [usage, setUsage] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const estimate = navigator.storage?.estimate?.();
    void estimate?.then((value) => live && setUsage(value.usage ?? null)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return usage;
}

export function DeviceStorage() {
  const usage = useOfflineStore((s) => s.usage);
  const progress = useOfflineStore((s) => s.progress);
  const marked = useOfflineStore((s) => Object.keys(s.marks).length);
  const removeDownloads = useOfflineStore((s) => s.removeDownloads);
  const [busy, setBusy] = useState(false);
  const origin = useOriginUsage(usage.bytes);

  const remove = async () => {
    setBusy(true);
    try {
      await removeDownloads();
      toastSuccess('Downloads removed from this device');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Group
      title="On this device"
      testId="device-storage"
      foot={
        marked === 0
          ? 'Choose “Make available offline” in a file or folder’s menu to keep it on this device.'
          : `Removing downloads deletes the files from this device and turns off Available offline for ${marked} ${marked === 1 ? 'item' : 'items'}.`
      }
    >
      <SyncRow />
      <Row line="offline" label="Available offline" value={`${usage.files} ${usage.files === 1 ? 'file' : 'files'} · ${formatBytes(usage.bytes)}`} />
      {origin !== null ? <Row line="monitor" label="Stored in this browser" hint="Everything Drift keeps here" value={formatBytes(origin)} /> : null}
      {progress && progress.total > 0 ? (
        <div className="px-3.5 py-2.5">
          <Note role="status">
            Downloading {progress.done} of {progress.total} files…
          </Note>
        </div>
      ) : null}
      <Row
        line="trash"
        label="Downloads"
        control={
          <button type="button" className={ROW_BUTTON} onClick={() => void remove()} disabled={busy || (marked === 0 && usage.files === 0)}>
            Remove downloads
          </button>
        }
      />
    </Group>
  );
}

/** Whether this device's copy is in step with the server, in words, with Sync now while changes wait. */
function SyncRow() {
  const online = useSyncStore((s) => s.isOnline && s.isBackendAvailable);
  const syncing = useSyncStore((s) => s.isSyncing);
  const pending = useSyncStore((s) => s.pendingCount);
  const last = useSyncStore((s) => s.lastSyncAt);
  const tone = !online ? 'quiet' : pending > 0 ? 'warn' : 'ok';
  const status = !online ? 'Offline' : syncing ? 'Syncing' : pending > 0 ? `${pending} ${pending === 1 ? 'change' : 'changes'} waiting` : 'Up to date';
  return (
    <StatusRow
      line="sync"
      label="Sync"
      hint={last ? `Last synced ${relativeTime(new Date(last).toISOString())}` : undefined}
      tone={tone}
      status={status}
      action={online && pending > 0 && !syncing ? 'Sync now' : undefined}
      onAction={() => void useSyncStore.getState().triggerSync()}
      testId="sync-row"
    />
  );
}
