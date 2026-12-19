/**
 * @file UploadTray.test.tsx
 * @description Tests the tray and the conflict dialog: the header text and controls, rows by state, the inline conflict links, opening a finished file, folding into the chip, and the dialog's choices with "apply to all".
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUploadStore, type TaskStatus, type UploadTask } from '@/stores/uploadStore';

const manager = vi.hoisted(() => ({
  pauseAll: vi.fn(),
  resumeAll: vi.fn(),
  pauseTask: vi.fn(),
  resumeTask: vi.fn(),
  cancelTask: vi.fn(),
  retryTask: vi.fn(),
  resolveConflict: vi.fn(),
  clearFinished: vi.fn(),
}));
vi.mock('./UploadManager', () => ({ uploadManager: manager }));

const { UploadTray } = await import('./UploadTray');
const { ConflictDialog } = await import('./ConflictDialog');

function task(id: string, status: TaskStatus, extra: Partial<UploadTask> = {}): UploadTask {
  return { id, workspace: 'w', name: `${id}.txt`, rootParent: '', dir: '', parent: '', size: 2048, mime: 'text/plain', mode: 'batch', conflict: 'ask', status, sent: 0, ...extra };
}

function load(...tasks: UploadTask[]) {
  act(() => {
    useUploadStore.getState().reset();
    useUploadStore.getState().add(tasks);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useUploadStore.getState().reset();
});
afterEach(() => vi.useRealTimers());

describe('UploadTray', () => {
  it('renders nothing without uploads', () => {
    const { container } = render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers Show for the newest finished file, and moves above the selection pill while something is selected', async () => {
    const onShow = vi.fn();
    load(task('a', 'done', { sent: 2048, itemId: 'ia' }), task('b', 'done', { sent: 2048, itemId: 'ib', parent: 'fold' }));
    render(<UploadTray mobile={false} onOpen={vi.fn()} onShow={onShow} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(onShow).toHaveBeenCalledWith('ib', 'fold');
    const tray = screen.getByTestId('upload-tray');
    expect(tray.className).toContain('bottom-[84px]');
    const { useSelectionStore } = await import('@/stores/selectionStore');
    act(() => useSelectionStore.getState().select({ type: 'file', id: 'x' }));
    expect(tray.className).toContain('bottom-[148px]');
    act(() => useSelectionStore.getState().clearSelection());
  });

  it('says how far the batch is and offers pause all and collapse', () => {
    load(task('a', 'done', { sent: 2048 }), task('b', 'uploading', { sent: 1024 }), task('c', 'queued'));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);

    expect(screen.getByRole('region', { name: 'Uploads' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Uploading 2 of 3' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause all' }));
    expect(manager.pauseAll).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse uploads' }));
    expect(screen.queryAllByTestId('upload-row')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Uploading 2 of 3' })).toBeInTheDocument(); // the header stays
  });

  it('reads Done, a percentage or Waiting on each row and the bytes left in the header', () => {
    load(task('a', 'done', { size: 1000, sent: 1000 }), task('b', 'uploading', { size: 1000, sent: 640 }), task('c', 'queued', { size: 1000 }));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    const row = (name: string) => screen.getAllByTestId('upload-row').find((candidate) => candidate.textContent?.includes(name));
    expect(row('a.txt')).toHaveTextContent('Done');
    expect(row('b.txt')).toHaveTextContent('64%');
    expect(row('c.txt')).toHaveTextContent('Waiting');
    expect(screen.getByTestId('upload-left')).toHaveTextContent('1.3 KB left');
    expect(screen.getByTestId('upload-ring')).toBeInTheDocument();
  });

  it('shows a progress bar for the file being sent', () => {
    load(task('b', 'uploading', { size: 1000, sent: 250 }));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    expect(screen.getByRole('progressbar', { name: 'Uploading b.txt' })).toHaveAttribute('aria-valuenow', '25');
  });

  it('puts the choice for a taken name in the row: keep both, replace, skip', () => {
    load(task('a', 'conflict'));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    const row = screen.getByTestId('upload-row');
    expect(row).toHaveTextContent('Name exists');
    fireEvent.click(within(row).getByRole('button', { name: 'Keep both' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Replace' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Skip' }));
    expect(manager.resolveConflict.mock.calls).toEqual([
      ['a', 'suffix'],
      ['a', 'replace'],
      ['a', 'skip'],
    ]);
  });

  it('opens a finished file when its row is clicked', () => {
    const onOpen = vi.fn();
    load(task('a', 'done', { itemId: 'item1', sent: 2048 }));
    render(<UploadTray mobile={false} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open a.txt' }));
    expect(onOpen).toHaveBeenCalledWith('item1');
  });

  it('shows a failure with its message and a retry button', () => {
    load(task('a', 'failed', { error: 'Not enough storage' }));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    expect(screen.getByTestId('upload-row')).toHaveTextContent('Not enough storage');
    expect(screen.getByRole('heading', { name: '1 file did not upload' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry a.txt' }));
    expect(manager.retryTask).toHaveBeenCalledWith('a');
  });

  it('offers pause and cancel on a running big file', () => {
    load(task('movie', 'uploading', { mode: 'tus', size: 100, sent: 10 }));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause movie.txt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel movie.txt' }));
    expect(manager.pauseTask).toHaveBeenCalledWith('movie');
    expect(manager.cancelTask).toHaveBeenCalledWith('movie');
  });

  it('folds into a chip a few seconds after everything went well, and comes back on click', () => {
    vi.useFakeTimers();
    load(task('a', 'done', { sent: 2048 }), task('b', 'done', { sent: 2048 }));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Uploaded 2 files' })).toBeInTheDocument();

    act(() => void vi.advanceTimersByTime(4100));
    expect(screen.getByTestId('upload-chip')).toHaveTextContent('Uploaded 2 files');
    expect(screen.queryByTestId('upload-tray')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show uploads' }));
    expect(screen.getByTestId('upload-tray')).toBeInTheDocument();
  });

  it('dismisses finished uploads', () => {
    load(task('a', 'done', { sent: 2048 }));
    render(<UploadTray mobile={false} onOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss uploads' }));
    expect(manager.clearFinished).toHaveBeenCalled();
  });
});

describe('ConflictDialog', () => {
  it('asks about the first conflict and applies the choice to it', () => {
    load(task('a', 'conflict'));
    render(<ConflictDialog />);
    expect(screen.getByRole('dialog')).toHaveTextContent('a.txt');
    expect(screen.queryByLabelText(/Apply to all/)).toBeNull(); // only one conflict
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }));
    expect(manager.resolveConflict).toHaveBeenCalledWith('a', 'suffix', false);
  });

  it('offers apply to all when several wait', () => {
    load(task('a', 'conflict'), task('b', 'conflict'), task('c', 'conflict'));
    render(<ConflictDialog />);
    expect(screen.getByLabelText('Apply to all (3)')).toBeChecked();
    // The buttons name how many files they act on.
    expect(screen.getByRole('button', { name: 'Skip all 3' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Replace all 3' }));
    expect(manager.resolveConflict).toHaveBeenCalledWith('a', 'replace', true);
  });

  it('counts only the files that wait for an answer: a second drop of two files into a folder of finished files asks about two', () => {
    load(task('old1', 'done'), task('old2', 'done'), task('old3', 'done'), task('a', 'conflict'), task('b', 'conflict'));
    render(<ConflictDialog />);
    expect(screen.getByLabelText('Apply to all (2)')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Keep both for all 2' })).toBeInTheDocument();
  });

  it('asks about the first name in order, and one at a time when apply to all is unchecked', () => {
    load(task('n200', 'conflict'), task('n10', 'conflict'), task('n2', 'conflict'));
    render(<ConflictDialog />);
    expect(screen.getByRole('dialog')).toHaveTextContent('n2.txt');
    fireEvent.click(screen.getByLabelText('Apply to all (3)'));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(manager.resolveConflict).toHaveBeenCalledWith('n2', 'skip', false);
  });

  it('does not show up without conflicts, and stays closed after being closed until a new conflict arrives', () => {
    load(task('a', 'uploading'));
    const { rerender } = render(<ConflictDialog />);
    expect(screen.queryByRole('dialog')).toBeNull();

    load(task('a', 'conflict'));
    rerender(<ConflictDialog />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
