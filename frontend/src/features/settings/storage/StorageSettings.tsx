/**
 * @file StorageSettings.tsx
 * @description Settings › Storage, on Frameer's settings kit: statistics tiles (space used against the quota, items, the trash, page history), the usage bar on a card (Frameer's SegmentBar split by kind in the colors of the item icons; kind and size replace the heading line on hover) with a line per kind under it, what the trash and the cleanup still hold (FreeSpace, with Empty trash), the largest files as rows that lead to their folder, this device (DeviceStorage: sync, offline files, Remove downloads), the version history row that opens in place to the retention (versions to keep, days to keep them, the page history cap) and Download everything.
 * Based on planneer@a73f6b2:frontend/src/components/layout/StorageSettings.tsx (the storage overview section)
 *
 * The usage figure counts every distinct blob once, old versions and trash included; the bar adds up the current size of
 * live items, the page history, the trash and what is being cleared, so old versions of files are the part it leaves out. Retention is saved on the workspace; the server prunes nightly.
 * The device section (downloads for offline use) is DeviceStorage. "Download everything" starts the workspace export through the browser's own download (any member may; the server checks).
 * Used by: the settings page (Storage).
 */
import { useEffect, useId, useState, type FormEvent } from 'react';
import { FreePill, SegmentBar, toastError, toastSuccess, type BarSegment, type MeterLevel } from '@frameer/components';
import { FIELD, Group, Note, ROW_BUTTON, Row, SAVE_BUTTON, StatTile, StatTiles, Switch } from '@frameer/settings';
import { downloadWorkspace } from '@/api/downloadApi';
import { fetchStorage, saveRetention, type KindBytes, type Retention, type StorageReport } from '@/api/storageApi';
import { followFreedSpace } from '@/items/freedSpace';
import { ItemName } from '@/items/ui/ItemName';
import { kindColor } from '@/items/ui/kindColors';
import { folderHref } from '@/items/hrefs';
import { formatBytes } from '@/lib/format';
import { DeviceStorage } from './DeviceStorage';
import { FreeSpace } from './FreeSpace';

const KIND_LABELS: Record<string, string> = {
  images: 'Images',
  video: 'Video',
  audio: 'Audio',
  documents: 'Documents',
  archives: 'Archives',
  native: 'Pages, tasks, whiteboards',
  pageHistory: 'Page history',
  trash: 'In the trash',
  clearing: 'Being cleared',
  other: 'Other files',
};

/** Said in words beside the pill: its colour is never alone. */
const LEVEL_WORDS: Record<MeterLevel, string> = { normal: '', watch: ', getting full', critical: ', almost full' };

function UsageBar({ report }: { report: StorageReport }) {
  const total = report.quota > 0 ? report.quota : Math.max(report.used, 1);
  const percent = Math.min(100, Math.round((report.used / total) * 100));
  // The trash and what is being cleared take space too: without them the bar would show room that is not there.
  const rows: KindBytes[] = [...report.breakdown, ...[report.pageHistory, report.trash, report.clearing].filter((kind) => kind.bytes > 0)];
  const level: MeterLevel = report.quota > 0 && percent >= 95 ? 'critical' : report.quota > 0 && percent >= 80 ? 'watch' : 'normal';
  const [active, setActive] = useState<BarSegment | null>(null);
  const segments = rows.map((k) => ({ id: k.kind, label: KIND_LABELS[k.kind] ?? k.kind, value: k.bytes, color: kindColor(k.kind) }));
  return (
    <section aria-labelledby="storage-usage" className="flex flex-col gap-2.5 rounded-2xl bg-[var(--paper)] px-3.5 py-3 shadow-[0_0_0_1px_var(--line)]">
      <div className="flex items-center justify-between gap-3">
        <h3 id="storage-usage" className="text-sm font-semibold text-[var(--ink)]">
          {active ? (
            `${active.label} ${formatBytes(active.value)}`
          ) : report.quota > 0 ? (
            <FreePill
              segments={segments}
              total={total}
              free={formatBytes(Math.max(report.quota - report.used, 0))}
              size={formatBytes(report.quota)}
              level={level}
            />
          ) : (
            `${formatBytes(report.used)} used`
          )}
        </h3>
        <span className="text-xs text-[var(--ink-2)]">{report.quota > 0 ? `${percent}% used${LEVEL_WORDS[level]}` : 'No limit'}</span>
      </div>
      <SegmentBar segments={segments} total={total} height={10} label="Space used" format={formatBytes} onActive={setActive} />
      <ul className="flex flex-col gap-1.5" aria-label="Storage by kind">
        {rows.map((kind) => (
          <li key={kind.kind} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: kindColor(kind.kind) }} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{KIND_LABELS[kind.kind] ?? kind.kind}</span>
            <span className="text-xs text-[var(--ink-2)]">{kind.count} {kind.kind === 'pageHistory' ? (kind.count === 1 ? 'snapshot file' : 'snapshot files') : kind.count === 1 ? 'item' : 'items'}</span>
            <span className="w-16 text-right tabular-nums text-[var(--ink)]">{formatBytes(kind.bytes)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The figures at the top: space against the quota, how many items, the trash and the page history. */
function Figures({ report }: { report: StorageReport }) {
  const items = report.breakdown.reduce((sum, kind) => sum + kind.count, 0);
  const percent = report.quota > 0 ? Math.min(100, Math.round((report.used / report.quota) * 100)) : 0;
  return (
    <StatTiles columns={4} label="Storage figures">
      <StatTile line="database" label="Used" value={formatBytes(report.used)} hint={report.quota > 0 ? `${percent}% of ${formatBytes(report.quota)}` : 'No limit set'} testId="stat-used" />
      <StatTile line="drive" label="Items" value={items.toLocaleString()} hint={`in ${report.breakdown.length} ${report.breakdown.length === 1 ? 'kind' : 'kinds'}`} testId="stat-items" />
      <StatTile line="trash" label="In the trash" value={formatBytes(report.trash.bytes)} hint={`${report.trash.count.toLocaleString()} ${report.trash.count === 1 ? 'item' : 'items'}`} testId="stat-trash" />
      <StatTile line="versions" label="Page history" value={formatBytes(report.pageHistory.bytes)} hint={`${report.pageHistory.count.toLocaleString()} snapshot ${report.pageHistory.count === 1 ? 'file' : 'files'}`} testId="stat-history" />
    </StatTiles>
  );
}

function Largest({ report }: { report: StorageReport }) {
  if (report.largest.length === 0) return null;
  return (
    <Group title="Largest files" testId="storage-largest">
      {report.largest.map((file) => (
        <Row key={file.id} line="file" label={<ItemName name={file.name} type="file" />} value={formatBytes(file.size)} href={file.parent ? folderHref(file.parent) : '/drive'} name={`Show ${file.name} in drive`} />
      ))}
    </Group>
  );
}

function NumberField({ label, value, onChange, min, max, disabled }: { label: string; value: string; onChange: (value: string) => void; min: number; max: number; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <label htmlFor={id} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
        {label}
      </label>
      <input id={id} type="number" inputMode="numeric" min={min} max={max} className={FIELD} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function RetentionRows({ workspaceId, initial }: { workspaceId: string; initial: Retention }) {
  const [saved, setSaved] = useState(initial);
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState(String(initial.keep));
  const [days, setDays] = useState(String(initial.days));
  const [pageDays, setPageDays] = useState(String(initial.pageDays));
  const [keepAllPages, setKeepAllPages] = useState(initial.keepAllPages);
  const [busy, setBusy] = useState(false);
  const keepValue = Number(keep);
  const daysValue = Number(days);
  const pageDaysValue = Number(pageDays);
  const valid =
    Number.isInteger(keepValue) && keepValue >= 1 && keepValue <= 1000 && Number.isInteger(daysValue) && daysValue >= 0 && daysValue <= 3650 &&
    Number.isInteger(pageDaysValue) && pageDaysValue >= 30 && pageDaysValue <= 3650;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      const next = { keep: keepValue, days: daysValue, pageDays: pageDaysValue, keepAllPages };
      await saveRetention(workspaceId, next);
      setSaved(next);
      setOpen(false);
      toastSuccess('Version retention saved');
    } catch {
      toastError('Could not save the retention. Only owners and admins can change it.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Group title="Version history" foot="Labelled file versions and named page versions are always kept.">
      <Row line="versions" label="Keep versions" hint="Files and pages" value={`${saved.keep} · ${saved.days} days · pages ${saved.keepAllPages ? 'forever' : `${saved.pageDays} days`}`} open={open} onOpenChange={setOpen} name="Change version history" testId="retention-row">
        <form onSubmit={(event) => void submit(event)} aria-label="Version history" className="space-y-3">
          <div className="flex items-end gap-3 max-sm:flex-col max-sm:items-stretch">
            <NumberField label="Versions to keep" min={1} max={1000} value={keep} onChange={setKeep} />
            <NumberField label="Days to keep" min={0} max={3650} value={days} onChange={setDays} />
          </div>
          <div className="flex items-end gap-3 max-sm:flex-col max-sm:items-stretch">
            <NumberField label="Page history length (days)" min={30} max={3650} value={pageDays} onChange={setPageDays} disabled={keepAllPages} />
            <span className="flex h-9 flex-none items-center gap-1 text-[13.5px] text-[var(--ink)] max-sm:h-11">
              Keep all page history
              <Switch on={keepAllPages} onChange={setKeepAllPages} label="Keep all page history" />
            </span>
          </div>
          <div className="flex justify-end">
            <button type="submit" className={SAVE_BUTTON} disabled={!valid || busy}>
              Save
            </button>
          </div>
        </form>
      </Row>
    </Group>
  );
}

function ExportAll({ workspaceId }: { workspaceId: string }) {
  return (
    <Group foot="One zip with every folder and file as you see them in Drive, your pages, task lists, whiteboards and databases as files Drive can open again, and all tasks in tasks.csv. The trash and older versions are not in it." label="Download everything">
      <Row
        line="download"
        label="Download everything"
        control={
          <button type="button" className={ROW_BUTTON} onClick={() => downloadWorkspace(workspaceId)}>
            Download everything (.zip)
          </button>
        }
      />
    </Group>
  );
}

interface StorageSettingsProps {
  workspaceId: string;
}

export function StorageSettings({ workspaceId }: StorageSettingsProps) {
  // The report is kept with the workspace it belongs to; one for another workspace shows as loading.
  const [loaded, setLoaded] = useState<{ workspaceId: string; report: StorageReport | null } | null>(null);
  const report = loaded?.workspaceId === workspaceId ? loaded.report : null;
  const failed = loaded?.workspaceId === workspaceId && loaded.report === null;

  // Emptying the trash changes the figures twice: at once, and when the server has removed the bytes.
  const emptied = () => {
    const update = (value: StorageReport) => setLoaded((current) => (current?.workspaceId === workspaceId ? { workspaceId, report: value } : current));
    fetchStorage(workspaceId).then(update, () => undefined);
    followFreedSpace(workspaceId, update);
  };

  useEffect(() => {
    let live = true;
    fetchStorage(workspaceId)
      .then((value) => live && setLoaded({ workspaceId, report: value }))
      .catch(() => live && setLoaded({ workspaceId, report: null }));
    return () => {
      live = false;
    };
  }, [workspaceId]);

  if (failed) return <Note role="alert">Could not load the storage report.</Note>;
  if (!report) return <Note role="status">Loading…</Note>;
  return (
    <div className="flex flex-col gap-6" data-testid="storage-settings">
      <Figures report={report} />
      <UsageBar report={report} />
      <FreeSpace workspaceId={workspaceId} report={report} onEmptied={emptied} />
      <Largest report={report} />
      <DeviceStorage />
      <RetentionRows workspaceId={workspaceId} initial={report.retention} />
      <ExportAll workspaceId={workspaceId} />
    </div>
  );
}
