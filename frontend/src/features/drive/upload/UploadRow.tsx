/**
 * @file UploadRow.tsx
 * @description One file in the upload tray: its glyph, name and state (a progress bar with a paper boat riding its end, Done, or why it did not go), the choice for a taken name, and its buttons, which show on hover and always on touch.
 * Used by: the upload tray.
 */
import { Pause, Play, RotateCcw, X } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { PaperBoat } from '@/items/pictures/LazyPictures';
import { hueVar } from '@frameer/lib/hues';
import { formatBytes } from '@/lib/format';
import type { UploadTask } from '@/stores/uploadStore';
import { uploadManager } from './UploadManager';

const LINK = 'font-semibold underline decoration-[var(--coral-line)] underline-offset-2 hover:text-[var(--coral-strong)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';
// On touch every button of the tray is a 44 px target; negative margins keep the rows at their drawn height.
const ROW_BUTTON =
  'flex h-7 w-7 pointer-coarse:-my-2 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';

function progressOf(task: UploadTask): number {
  if (task.status === 'done' || task.status === 'skipped') return 100;
  return task.size > 0 ? Math.min(100, Math.round((task.sent / task.size) * 100)) : 0;
}

function statusText(task: UploadTask, percent: number): string {
  switch (task.status) {
    case 'preparing':
      return 'Checking';
    case 'queued':
      return 'Waiting';
    case 'uploading':
      return `${percent}%`;
    case 'paused':
      return 'Paused';
    case 'offline':
      return 'Waiting for connection';
    case 'done':
      return 'Done';
    default:
      return formatBytes(task.size);
  }
}

export function UploadRow({ task, onOpen }: { task: UploadTask; onOpen: (itemId: string) => void }) {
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
      // In full: what to do about it is usually at the end of the sentence.
      detail = <div className="mt-0.5 break-words text-xs text-[var(--coral-ink)]">{task.error || 'The upload failed'}</div>;
      break;
    case 'done':
      detail = (
        <div className="mt-0.5 truncate text-xs text-[var(--ink-2)]" {...(task.warning ? { title: task.warning } : {})}>
          {task.warning ? task.warning : task.finalName && task.finalName !== task.name ? `Saved as ${task.finalName}` : 'Uploaded'}
        </div>
      );
      break;
    case 'skipped':
      detail = <div className="mt-0.5 text-xs text-[var(--ink-2)]">{task.already ? 'Already in Drive' : 'Skipped, the existing file was kept'}</div>;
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

  const statusStyle = task.status === 'done' ? { color: hueVar('green', 'ink') } : undefined;
  const open = task.status === 'done' && task.itemId !== undefined;
  const actions = task.status !== 'done' && task.status !== 'skipped';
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
      {/* The text gives way to the buttons under a mouse; a finger cannot hover, so there it stands beside them, except on a failed file, whose message needs the room. */}
      <span
        style={statusStyle}
        className={`flex-shrink-0 text-xs font-semibold tabular-nums text-[var(--ink-2)] ${actions ? 'group-hover:hidden group-focus-within:hidden pointer-coarse:group-hover:inline pointer-coarse:group-focus-within:inline' : ''} ${task.status === 'failed' || task.status === 'conflict' ? 'pointer-coarse:!hidden' : ''}`}
      >
        {statusText(task, percent)}
      </span>
      {actions ? (
        <span className="hidden flex-shrink-0 items-center group-hover:flex group-focus-within:flex pointer-coarse:-mr-3 pointer-coarse:flex">
          {task.status === 'uploading' ? (
            <button type="button" className={`${ROW_BUTTON} pointer-coarse:hidden`} aria-label={`Pause ${name}`} onClick={() => uploadManager.pauseTask(task.id)}>
              <Pause className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {task.status === 'paused' ? (
            <button type="button" className={ROW_BUTTON} aria-label={`Resume ${name}`} onClick={() => uploadManager.resumeTask(task.id)}>
              <Play className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {task.status === 'failed' && !task.lost ? (
            <button type="button" className={ROW_BUTTON} aria-label={`Retry ${name}`} onClick={() => uploadManager.retryTask(task.id)}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" className={ROW_BUTTON} aria-label={`Cancel ${name}`} onClick={() => uploadManager.cancelTask(task.id)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>
      ) : null}
    </li>
  );
}
