/**
 * @file UploadTray.tsx
 * @description The upload tray: a card above the create button (it rises above the selection pill while something is selected) that says how far the upload is, how long it still takes and what it waits for, lists its files, and has buttons to pause, resume, cancel and retry all of it. It stays while you navigate, and folds into a small "uploaded" chip when everything is done.
 *
 * Rows are limited to the most relevant 60 (conflicts, failures and running files first), because a folder of thousands of
 * files would otherwise render thousands of rows. A finished row opens the file, and Show goes to the newest one.
 * Used by: the app shell (inside the stage).
 */
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@frameer/components';
import { Check, ChevronDown, Pause, Play, Upload, X } from '@/items/icons/lucide';
import { useSelectionStore } from '@/stores/selectionStore';
import { useUploadStore, type UploadTask } from '@/stores/uploadStore';
import { isBusy, summarize, trayRows } from '@/stores/selectors/uploads';
import { detailLine, headline } from './trayText';
import { uploadManager } from './UploadManager';
import { UploadRow } from './UploadRow';
import { useTimeLeft } from './useTimeLeft';

/** Rows shown at most. */
const MAX_ROWS = 60;
/** The chip appears this long after the last file finished (ms). */
const FOLD_AFTER_MS = 4000;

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

const SHOW_BUTTON =
  'flex h-9 pointer-coarse:-my-1 pointer-coarse:h-11 flex-none items-center rounded-full px-3 text-sm font-semibold text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';
const HEADER_BUTTON =
  'flex h-9 w-9 pointer-coarse:-my-1 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';

/** Pause or resume everything: a labelled button in the tray, an icon in its folded header. */
function PauseAll({ paused, icon = false }: { paused: boolean; icon?: boolean }) {
  const Icon = paused ? Play : Pause;
  const toggle = () => (paused ? uploadManager.resumeAll() : uploadManager.pauseAll());
  const label = paused ? 'Resume all' : 'Pause all';
  if (icon) {
    return (
      <button type="button" className={HEADER_BUTTON} aria-label={label} onClick={toggle}>
        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
    );
  }
  return (
    <Button variant="secondary" size="sm" className="pointer-coarse:min-h-11" onClick={toggle}>
      <Icon className="mr-1.5 h-4 w-4" aria-hidden="true" />
      {label}
    </Button>
  );
}

/** The buttons for all files at once, under the list. Cancelling asks first: it cannot be taken back. */
function TrayActions({ busy, paused, retryable, left }: { busy: boolean; paused: boolean; retryable: boolean; left: number }) {
  const [asking, setAsking] = useState(false);
  if (asking && busy) {
    return (
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] bg-[var(--paper)] px-3 py-2">
        <span className="min-w-0 flex-1 pl-1 text-[13px] text-[var(--ink)]">{left === 1 ? 'Cancel this file?' : `Cancel ${left.toLocaleString()} files?`}</span>
        <Button variant="ghost" size="sm" className="pointer-coarse:min-h-11" onClick={() => setAsking(false)}>
          Keep going
        </Button>
        <Button
          variant="primary"
          size="sm"
          className="pointer-coarse:min-h-11"
          onClick={() => {
            setAsking(false);
            uploadManager.cancelAll();
          }}
        >
          Cancel upload
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] bg-[var(--paper)] px-3 py-2">
      {busy ? <PauseAll paused={paused} /> : null}
      {retryable ? (
        <Button variant="secondary" size="sm" className="pointer-coarse:min-h-11" onClick={() => uploadManager.retryAll()}>
          Retry failed
        </Button>
      ) : null}
      {busy ? (
        <Button variant="ghost" size="sm" className="ml-auto pointer-coarse:min-h-11" onClick={() => setAsking(true)}>
          Cancel all
        </Button>
      ) : null}
    </div>
  );
}

export function UploadTray({ mobile, onOpen, onShow }: { mobile: boolean; onOpen: (itemId: string) => void; onShow?: (itemId: string, folderId: string) => void }) {
  const tasksById = useUploadStore((s) => s.tasks);
  const order = useUploadStore((s) => s.order);
  const collapsed = useUploadStore((s) => s.collapsed);
  const paused = useUploadStore((s) => s.paused);
  const hold = useUploadStore((s) => s.hold);
  const earlier = useUploadStore((s) => s.earlier);
  const collecting = useUploadStore((s) => s.collecting > 0);
  const setCollapsed = useUploadStore((s) => s.setCollapsed);

  const tasks = useMemo(() => order.map((id) => tasksById[id]).filter((t): t is UploadTask => t !== undefined), [order, tasksById]);
  const summary = useMemo(() => summarize(tasks, earlier), [tasks, earlier]);
  const busy = isBusy(summary);
  const seconds = useTimeLeft(summary, busy && !paused && !hold);
  // What finished before a reload is known only by its number; nearly all skipped files are ones that were there.
  const already = useMemo(() => earlier.skipped + tasks.filter((task) => task.already).length, [tasks, earlier]);
  const rows = useMemo(() => trayRows(tasks, MAX_ROWS), [tasks]);
  // When everything went well, fold into the chip a few seconds after the last file. The chip belongs to one count of
  // files, so more uploads bring the tray back.
  const [foldedTotal, setFoldedTotal] = useState(0);
  const allWell = !busy && !collecting && summary.total > 0 && summary.failed === 0;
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

  if (summary.total === 0 && !collecting) return null;

  const title = headline(summary, { paused, hold, collecting });
  const detail = detailLine(summary, { paused, hold, already }, seconds);

  // On a phone the tray rests 12 px above the tab bar like the other floating bars (112 px from the bottom, as the selection pill does); while something is selected
  // it rests 12 px above the pill (54 px tall) instead, so the pill's Delete is never under it.
  const position = mobile
    ? `fixed ${selecting ? 'bottom-[178px]' : 'bottom-[112px]'} right-[18px] z-30 transition-[bottom] duration-200`
    : `absolute ${selecting ? 'bottom-[148px]' : 'bottom-[84px]'} right-5 z-30 transition-[bottom] duration-200`;
  const finish = () => {
    if (summary.failed > 0) uploadManager.dismissFailed();
    uploadManager.clearFinished();
  };
  // Full storage is waited out by hand, like a pause.
  const stopped = paused || hold === 'full';
  const retryable = tasks.some((task) => task.status === 'failed' && !task.lost);

  if (folded) {
    return (
      <div className={`${position} flex items-center float-surface rounded-full`} role="status" data-testid="upload-chip">
        <button type="button" className="flex h-11 items-center gap-2 rounded-full pl-3 pr-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]" onClick={() => setFoldedTotal(0)} aria-label="Show uploads">
          <Check className="h-4 w-4 text-[var(--coral-ink)]" aria-hidden="true" />
          {title}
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
      <div className={`py-3 pl-4 pr-3 ${collapsed ? '' : 'border-b border-[var(--line)]'}`}>
        <div className="flex items-center gap-2.5">
          <ProgressRing done={summary.bytesSent} total={summary.bytesTotal} />
          <h2 className="m-0 min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--ink)]" aria-live="polite">
            {title}
          </h2>
          {allWell && shown && onShow ? (
            <button type="button" className={SHOW_BUTTON} onClick={() => onShow(shown.itemId ?? '', shown.parent ?? '')}>
              Show
            </button>
          ) : null}
          {busy && collapsed ? <PauseAll icon paused={stopped} /> : null}
          {busy || collecting ? null : (
            <button type="button" className={HEADER_BUTTON} aria-label="Dismiss uploads" onClick={finish}>
              <X className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          )}
          {/* When all went well the tray folds by itself, and the headline needs the room next to Show. */}
          {allWell && shown && onShow ? null : (
            <button type="button" className={HEADER_BUTTON} aria-label={collapsed ? 'Expand uploads' : 'Collapse uploads'} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
              <ChevronDown className={`h-[18px] w-[18px] transition-transform ${collapsed ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          )}
        </div>
        {/* On a line of its own, as wide as the tray: the time left is what people look for. */}
        {detail ? (
          <p className="m-0 mt-1 pr-1 text-xs tabular-nums text-[var(--ink-2)]" data-testid="upload-left">
            {detail}
          </p>
        ) : null}
      </div>
      {collapsed ? null : (
        <>
          {/* The header is the one material; the rows are text, so they sit on paper and nothing of the list behind shows through them. */}
          <ul className="m-0 max-h-[300px] list-none overflow-y-auto bg-[var(--paper)] p-0">
            {rows.map((task) => (
              <UploadRow key={task.id} task={task} onOpen={onOpen} />
            ))}
          </ul>
          {tasks.length > rows.length ? (
            <p className="m-0 border-t border-[var(--line)] bg-[var(--paper)] px-4 py-2 text-xs text-[var(--ink-2)]">and {(tasks.length - rows.length).toLocaleString()} more</p>
          ) : null}
          {busy || retryable ? <TrayActions busy={busy} paused={stopped} retryable={retryable} left={summary.running + summary.waiting + summary.conflicts} /> : null}
        </>
      )}
    </section>
  );
}
