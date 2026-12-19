/**
 * @file UploadTray.tsx
 * @description The upload tray: a card above the create button (it rises above the selection pill while something is selected, and offers Show for the newest finished file) with a progress ring, "Uploading 2 of 5" and the bytes and time left under it, pause-all and collapse buttons, one row per file (its glyph, name, a progress bar with a paper boat riding its end while it sends and Done, a percentage or Waiting on the right), and an inline row when a name is taken. It stays while you navigate, and folds into a small "uploaded" chip when everything is done.
 *
 * Rows are limited to the most relevant 60 (conflicts, failures and running files first), because a folder of thousands of
 * files would otherwise render thousands of rows. A finished row opens the file.
 * Used by: the app shell (inside the stage).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Pause, Play, RotateCcw, Upload, X } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { PaperBoat } from '@/items/pictures/LazyPictures';
import { hueVar } from '@frameer/lib/hues';
import { formatBytes } from '@/lib/format';
import { useSelectionStore } from '@/stores/selectionStore';
import { useUploadStore, type UploadTask } from '@/stores/uploadStore';
import { formatTimeLeft, isBusy, secondsLeft, summarize, trayRows, type UploadSummary } from '@/stores/selectors/uploads';
import { uploadManager } from './UploadManager';

/** Rows shown at most. */
const MAX_ROWS = 60;
/** The chip appears this long after the last file finished (ms). */
const FOLD_AFTER_MS = 4000;
/** Speed is measured over this window (ms). */
const SPEED_WINDOW_MS = 6000;

/** Bytes per second over the last few seconds, measured twice a second while the tray is busy. */
function useSpeed(sent: number, busy: boolean): number {
  const latest = useRef(sent);
  const samples = useRef<Array<{ at: number; sent: number }>>([]);
  const [speed, setSpeed] = useState(0);
  useEffect(() => {
    latest.current = sent;
  }, [sent]);
  useEffect(() => {
    if (!busy) return;
    samples.current = [];
    const timer = setInterval(() => {
      const now = Date.now();
      samples.current.push({ at: now, sent: latest.current });
      samples.current = samples.current.filter((s) => now - s.at <= SPEED_WINDOW_MS);
      const first = samples.current[0];
      if (first && now - first.at >= 1000) setSpeed(Math.max(0, (latest.current - first.sent) / ((now - first.at) / 1000)));
    }, 500);
    return () => clearInterval(timer);
  }, [busy]);
  return busy ? speed : 0;
}

function headline(summary: UploadSummary, paused: boolean): string {
  if (!isBusy(summary)) {
    if (summary.failed > 0) return summary.failed === 1 ? '1 file did not upload' : `${summary.failed} files did not upload`;
    const files = summary.done + summary.skipped;
    return files === 1 ? 'Uploaded 1 file' : `Uploaded ${files} files`;
  }
  if (summary.conflicts > 0 && summary.running === 0) return summary.conflicts === 1 ? '1 name needs a decision' : `${summary.conflicts} names need a decision`;
  if (paused) return `Paused · ${summary.finished} of ${summary.total}`;
  return `Uploading ${Math.min(summary.finished + 1, summary.total)} of ${summary.total}`;
}

/** "12 MB left · about 20 seconds" under the headline; just the bytes while the speed is not known yet. */
function detailLine(summary: UploadSummary, left: string | null): string {
  const bytes = `${formatBytes(Math.max(0, summary.bytesTotal - summary.bytesSent))} left`;
  if (!left) return bytes;
  const time = left.replace(/ left$/, '');
  return `${bytes} · ${time === 'a moment' ? time : `about ${time}`}`;
}

function progressOf(task: UploadTask): number {
  if (task.status === 'done' || task.status === 'skipped') return 100;
  return task.size > 0 ? Math.min(100, Math.round((task.sent / task.size) * 100)) : 0;
}

/** The progress ring in the tray's header: a track, a coral arc for the share of bytes sent, and an up arrow. */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  const radius = 11;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className="relative flex h-7 w-7 flex-shrink-0 items-center justify-center text-[var(--ink)]" aria-hidden="true" data-testid="upload-ring">
      <svg viewBox="0 0 28 28" className="absolute inset-0 -rotate-90">
        <circle cx="14" cy="14" r={radius} fill="none" stroke="var(--active)" strokeWidth="3" />
        <circle cx="14" cy="14" r={radius} fill="none" stroke="var(--coral)" strokeWidth="3" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - share)} className="transition-[stroke-dashoffset] duration-[var(--dur-base)] ease-[var(--ease-out)]" />
      </svg>
      <Upload className="h-3 w-3" strokeWidth={2} />
    </span>
  );
}

const LINK = 'font-semibold underline decoration-[var(--coral-line)] underline-offset-2 hover:text-[var(--coral-strong)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';
// On touch every button of the tray is a 44 px target; negative margins keep the header and rows at their drawn height.
const ROW_BUTTON =
  'flex h-7 w-7 pointer-coarse:-my-2 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';

function Row({ task, onOpen }: { task: UploadTask; onOpen: (itemId: string) => void }) {
  const glyph = <ItemGlyph item={{ type: 'file', name: task.finalName ?? task.name, mime: task.mime }} size="sm" />;
  const name = task.finalName ?? task.name;
  const percent = progressOf(task);

  let detail: React.ReactNode;
  switch (task.status) {
    case 'conflict':
      detail = (
        <div className="mt-0.5 text-xs text-[var(--coral-ink)]">
          Name exists ·{' '}
          <button type="button" className={LINK} onClick={() => uploadManager.resolveConflict(task.id, 'suffix')}>
            Keep both
          </button>{' '}
          ·{' '}
          <button type="button" className={LINK} onClick={() => uploadManager.resolveConflict(task.id, 'replace')}>
            Replace
          </button>{' '}
          ·{' '}
          <button type="button" className={LINK} onClick={() => uploadManager.resolveConflict(task.id, 'skip')}>
            Skip
          </button>
        </div>
      );
      break;
    case 'failed':
      detail = <div className="mt-0.5 truncate text-xs text-[var(--coral-ink)]">{task.error ?? 'The upload failed'}</div>;
      break;
    case 'done':
      detail = (
        <div className="mt-0.5 truncate text-xs text-[var(--ink-2)]" {...(task.warning ? { title: task.warning } : {})}>
          {task.warning ? task.warning : task.finalName && task.finalName !== task.name ? `Saved as ${task.finalName}` : 'Uploaded'}
        </div>
      );
      break;
    case 'skipped':
      detail = <div className="mt-0.5 text-xs text-[var(--ink-2)]">Skipped, the existing file was kept</div>;
      break;
    default:
      // The file is a paper boat carried along its line, riding the end of what has been sent.
      detail = (
        <div className="relative mt-3">
          <PaperBoat seed={(task.id.charCodeAt(0) || 0) % 7} className="pointer-events-none absolute -top-[15px] h-4 w-[22px] -translate-x-1/2" style={{ left: `clamp(11px, ${percent}%, calc(100% - 11px))` }} />
          <div className="h-1 overflow-hidden rounded-full bg-[var(--active)]" role="progressbar" aria-label={`Uploading ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <div className="h-full rounded-full bg-[var(--coral)]" style={{ width: `${percent}%` }} />
          </div>
        </div>
      );
  }

  const status =
    task.status === 'paused'
      ? 'Paused'
      : task.status === 'offline'
        ? 'Waiting for connection'
        : task.status === 'queued' || task.status === 'preparing'
          ? 'Waiting'
          : task.status === 'uploading'
            ? `${percent}%`
            : task.status === 'conflict' || task.status === 'failed'
              ? `${formatBytes(task.sent)} / ${formatBytes(task.size)}`
              : task.status === 'done'
                ? 'Done'
                : formatBytes(task.size);
  const statusStyle = task.status === 'done' ? { color: hueVar('green', 'ink') } : undefined;

  const open = task.status === 'done' && task.itemId !== undefined;
  const title = (
    <div className="truncate text-[13px] font-medium text-[var(--ink)]" title={task.dir ? `${task.dir}/${name}` : name}>
      {name}
    </div>
  );

  return (
    // On touch the row is at least 44 px (a one-line row was 38 px), and a finished file's Open fills it.
    <li className="group flex items-center gap-2.5 px-4 py-2.5 pointer-coarse:min-h-11 pointer-coarse:py-0" data-testid="upload-row" data-status={task.status}>
      {glyph}
      {open ? (
        <button type="button" className="flex min-w-0 flex-1 flex-col justify-center self-stretch text-left pointer-coarse:py-1 focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]" onClick={() => onOpen(task.itemId ?? '')} aria-label={`Open ${name}`}>
          {title}
          {detail}
        </button>
      ) : (
        <div className="min-w-0 flex-1 pointer-coarse:py-1">
          {title}
          {detail}
        </div>
      )}
      <span style={statusStyle} className="flex-shrink-0 text-xs font-semibold tabular-nums text-[var(--ink-2)] group-hover:hidden group-focus-within:hidden">
        {status}
      </span>
      <span className="hidden flex-shrink-0 items-center group-hover:flex group-focus-within:flex">
        {task.status === 'uploading' && task.mode === 'tus' ? (
          <button type="button" className={ROW_BUTTON} aria-label={`Pause ${name}`} onClick={() => uploadManager.pauseTask(task.id)}>
            <Pause className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
        {task.status === 'paused' ? (
          <button type="button" className={ROW_BUTTON} aria-label={`Resume ${name}`} onClick={() => uploadManager.resumeTask(task.id)}>
            <Play className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
        {task.status === 'failed' ? (
          <button type="button" className={ROW_BUTTON} aria-label={`Retry ${name}`} onClick={() => uploadManager.retryTask(task.id)}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
        {task.status !== 'done' && task.status !== 'skipped' ? (
          <button type="button" className={ROW_BUTTON} aria-label={`Cancel ${name}`} onClick={() => uploadManager.cancelTask(task.id)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </span>
    </li>
  );
}

const SHOW_BUTTON =
  'flex h-9 pointer-coarse:-my-1 pointer-coarse:h-11 flex-none items-center rounded-full px-3 text-sm font-semibold text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';
const HEADER_BUTTON =
  'flex h-9 w-9 pointer-coarse:-my-1 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';

export function UploadTray({ mobile, onOpen, onShow }: { mobile: boolean; onOpen: (itemId: string) => void; onShow?: (itemId: string, folderId: string) => void }) {
  const tasksById = useUploadStore((s) => s.tasks);
  const order = useUploadStore((s) => s.order);
  const collapsed = useUploadStore((s) => s.collapsed);
  const paused = useUploadStore((s) => s.paused);
  const setCollapsed = useUploadStore((s) => s.setCollapsed);

  const tasks = useMemo(() => order.map((id) => tasksById[id]).filter((t): t is UploadTask => t !== undefined), [order, tasksById]);
  const summary = useMemo(() => summarize(tasks), [tasks]);
  const busy = isBusy(summary);
  const speed = useSpeed(summary.bytesSent, busy && !paused);
  const left = formatTimeLeft(secondsLeft(summary, speed));
  const rows = useMemo(() => trayRows(tasks, MAX_ROWS), [tasks]);
  // When everything went well, fold into the chip a few seconds after the last file. The chip belongs to one count of
  // files, so more uploads bring the tray back.
  const [foldedTotal, setFoldedTotal] = useState(0);
  const allWell = !busy && summary.total > 0 && summary.failed === 0;
  useEffect(() => {
    if (!allWell) return;
    const total = summary.total;
    const timer = setTimeout(() => setFoldedTotal(total), FOLD_AFTER_MS);
    return () => clearTimeout(timer);
  }, [allWell, summary.total]);
  const folded = allWell && foldedTotal === summary.total;
  // "Show" goes to the newest finished file: its folder opens, the list scrolls to it and flashes it.
  const shown = [...tasks].reverse().find((task) => task.status === 'done' && task.itemId !== undefined);
  const selecting = useSelectionStore((state) => Object.keys(state.selected).length > 0);

  if (summary.total === 0) return null;

  // On a phone the tray rests 12 px above the tab bar like the other floating bars (112 px from the bottom, as the selection pill does); while something is selected
  // it rests 12 px above the pill (54 px tall) instead, so the pill's Delete is never under it.
  const position = mobile
    ? `fixed ${selecting ? 'bottom-[178px]' : 'bottom-[112px]'} right-[18px] z-30 transition-[bottom] duration-200`
    : `absolute ${selecting ? 'bottom-[148px]' : 'bottom-[84px]'} right-5 z-30 transition-[bottom] duration-200`;
  const finish = () => uploadManager.clearFinished();

  if (folded) {
    return (
      <div className={`${position} flex items-center float-surface rounded-full`} role="status" data-testid="upload-chip">
        <button type="button" className="flex h-11 items-center gap-2 rounded-full pl-3 pr-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]" onClick={() => setFoldedTotal(0)} aria-label="Show uploads">
          <Check className="h-4 w-4 text-[var(--coral-ink)]" aria-hidden="true" />
          {headline(summary, false)}
        </button>
        {shown && onShow ? (
          <button type="button" className={SHOW_BUTTON} onClick={() => onShow(shown.itemId ?? '', shown.parent ?? '')}>
            Show
          </button>
        ) : null}
        <button type="button" className={HEADER_BUTTON} onClick={finish} aria-label="Dismiss">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <section
      role="region"
      aria-label="Uploads"
      className={`${position} w-[344px] max-w-[calc(100vw-36px)] float-surface overflow-hidden rounded-[var(--radius-card)]`}
      data-testid="upload-tray"
    >
      <div className={`flex items-center gap-2.5 py-3 pl-4 pr-3 ${collapsed ? '' : 'border-b border-[var(--line)]'}`}>
        <ProgressRing done={summary.bytesSent} total={summary.bytesTotal} />
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-[14px] font-semibold text-[var(--ink)]" aria-live="polite">
            {headline(summary, paused)}
          </h2>
          {busy && !paused ? (
            <p className="m-0 truncate text-xs text-[var(--ink-2)]" data-testid="upload-left">
              {detailLine(summary, left)}
            </p>
          ) : null}
        </div>
        {shown && onShow ? (
          <button type="button" className={SHOW_BUTTON} onClick={() => onShow(shown.itemId ?? '', shown.parent ?? '')}>
            Show
          </button>
        ) : null}
        {busy ? (
          <button type="button" className={HEADER_BUTTON} aria-label={paused ? 'Resume all' : 'Pause all'} onClick={() => (paused ? uploadManager.resumeAll() : uploadManager.pauseAll())}>
            {paused ? <Play className="h-[18px] w-[18px]" aria-hidden="true" /> : <Pause className="h-[18px] w-[18px]" aria-hidden="true" />}
          </button>
        ) : (
          <button type="button" className={HEADER_BUTTON} aria-label="Dismiss uploads" onClick={finish}>
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        )}
        <button type="button" className={HEADER_BUTTON} aria-label={collapsed ? 'Expand uploads' : 'Collapse uploads'} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          <ChevronDown className={`h-[18px] w-[18px] transition-transform ${collapsed ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </div>
      {collapsed ? null : (
        <>
          {/* The header is the one material; the rows are text, so they sit on paper and nothing of the list behind shows through them. */}
          <ul className="m-0 max-h-[300px] list-none overflow-y-auto bg-[var(--paper)] p-0">
            {rows.map((task) => (
              <Row key={task.id} task={task} onOpen={onOpen} />
            ))}
          </ul>
          {tasks.length > rows.length ? (
            <p className="m-0 border-t border-[var(--line)] bg-[var(--paper)] px-4 py-2 text-xs text-[var(--ink-2)]">and {tasks.length - rows.length} more</p>
          ) : null}
        </>
      )}
    </section>
  );
}
