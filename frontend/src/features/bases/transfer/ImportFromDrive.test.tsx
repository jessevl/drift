/**
 * @file ImportFromDrive.test.tsx
 * @description Tests "Turn into a base…" on a Drive file: the wizard opens with that file already chosen as the source, for a new base in the file's folder, and the file's bytes are read once.
 * Used by: Vitest.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('@/api/downloadApi', () => ({ fetchItemBytes: vi.fn() }));
vi.mock('./ImportWizard', () => ({
  ImportWizard: (props: { target: { parent?: string }; initialFile?: { name: string; bytes: ArrayBuffer } }) => (
    <div data-testid="wizard" data-parent={props.target.parent} data-name={props.initialFile?.name} data-bytes={props.initialFile?.bytes.byteLength} />
  ),
}));

const { fetchItemBytes } = await import('@/api/downloadApi');
const { ImportFromDrive } = await import('./ImportFromDrive');
const { useImportRequestStore } = await import('@/stores/importRequestStore');

beforeEach(() => {
  navigate.mockReset();
  vi.mocked(fetchItemBytes).mockReset();
  vi.mocked(fetchItemBytes).mockResolvedValue(new ArrayBuffer(8));
  useImportRequestStore.getState().close();
});

describe('ImportFromDrive', () => {
  it('draws nothing until a file is requested', () => {
    render(<ImportFromDrive />);
    expect(screen.queryByTestId('wizard')).toBeNull();
    expect(fetchItemBytes).not.toHaveBeenCalled();
  });

  it('opens the wizard with the requested file as its source, in the file\'s folder', async () => {
    render(<ImportFromDrive />);
    act(() => useImportRequestStore.getState().open({ itemId: 'x1', name: 'Budget.xlsx', parent: 'folderA' }));
    const wizard = await screen.findByTestId('wizard');
    expect(fetchItemBytes).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchItemBytes).mock.calls[0]?.[0]).toBe('x1');
    expect(wizard).toHaveAttribute('data-name', 'Budget.xlsx');
    expect(wizard).toHaveAttribute('data-bytes', '8');
    expect(wizard).toHaveAttribute('data-parent', 'folderA');
  });

  it('closes the request when the file cannot be read', async () => {
    vi.mocked(fetchItemBytes).mockRejectedValue(new Error('gone'));
    render(<ImportFromDrive />);
    act(() => useImportRequestStore.getState().open({ itemId: 'x2', name: 'a.xlsx', parent: '' }));
    await waitFor(() => expect(useImportRequestStore.getState().request).toBeNull());
    expect(screen.queryByTestId('wizard')).toBeNull();
  });
});
