/**
 * @file StorageMeter.tsx
 * @description The Drive pane's footer: one line "1.2 GB of 10 GB used" over Frameer's SegmentBar (the room left shows as dots); while a segment is hovered or focused the line reads its kind and size instead. The numbers are the workspace storage report that Settings, Storage shows (used, the workspace quota, the breakdown and the trash); it is read again when an upload ends or runs into the limit; without a quota the bar shows the split of what is used and the line says just "used". Before the report arrives, or when it fails, the line shows the used bytes the workspace record carries.
 * Used by: DrivePane.
 */
import { useEffect, useState } from 'react';
import { fetchStorage, type StorageReport } from '@/api/storageApi';
import { SegmentBar, type BarSegment } from '@frameer/components';
import { kindColor } from '@/items/ui/kindColors';
import { formatBytes } from '@/lib/format';
import { FINISHED, useUploadStore } from '@/stores/uploadStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const KIND_LABELS: Record<string, string> = {
  images: 'Images',
  video: 'Video',
  audio: 'Audio',
  documents: 'Documents',
  archives: 'Archives',
  native: 'Pages and tasks',
  trash: 'In the trash',
  clearing: 'Being cleared',
  other: 'Other',
};

interface StorageMeterProps {
  workspaceId: string | null;
  /** The bytes used from the workspace record, kept up to date by the server: shown until the report arrives, and the cue to fetch it again. */
  storageUsed: number;
}

export function StorageMeter({ workspaceId, storageUsed }: StorageMeterProps) {
  const [loaded, setLoaded] = useState<{ workspaceId: string; report: StorageReport } | null>(null);
  const uploads = useUploadStore((s) => (s.hold === 'full' ? 'full' : s.order.some((id) => !FINISHED.has(s.tasks[id]?.status ?? 'done')) ? 'busy' : 'idle'));
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    fetchStorage(workspaceId).then(
      (report) => {
        if (!live) return;
        setLoaded({ workspaceId, report });
        useWorkspaceStore.getState().setStorageUsed(workspaceId, report.used);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [workspaceId, storageUsed, uploads]);

  const [active, setActive] = useState<BarSegment | null>(null);
  const report = loaded && loaded.workspaceId === workspaceId ? loaded.report : null;
  const used = report?.used ?? storageUsed;
  const quota = report?.quota ?? 0;
  const segments = (report ? [...report.breakdown, report.trash, report.clearing] : []).map((kind) => ({ id: kind.kind, label: KIND_LABELS[kind.kind] ?? kind.kind, value: kind.bytes, color: kindColor(kind.kind) }));

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-xs text-[var(--ink-2)] tabular-nums" data-testid="storage-meter">
        {active ? `${active.label} ${formatBytes(active.value)}` : quota > 0 ? `${formatBytes(used)} of ${formatBytes(quota)} used` : `${formatBytes(used)} used`}
      </p>
      {report ? <SegmentBar segments={segments} total={quota > 0 ? quota : Math.max(used, 1)} height={6} label="Space used" format={formatBytes} onActive={setActive} /> : <div aria-hidden="true" className="h-[6px]" />}
    </div>
  );
}
