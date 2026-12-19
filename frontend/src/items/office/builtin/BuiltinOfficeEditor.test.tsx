/**
 * @file BuiltinOfficeEditor.test.tsx
 * @description The document editor's pane stays out of reach (hidden, busy, "Opening…" over it) until its editor reports ready, and shows once it is ready or has failed: the spreadsheet engine draws its name box and grid before the workbook is open, and a cell chosen there was lost when it opened.
 */
import { useEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { PaneProps } from './panes/paneTypes';

const pane: { props: PaneProps | null } = { props: null };

function FakePane(props: PaneProps) {
  // The test calls the pane's callbacks as the real editor would, once it has mounted.
  useEffect(() => {
    pane.props = props;
  });
  return <input aria-label="Name box" />;
}

vi.mock('./panes/XlsxPane', () => ({ XlsxPane: FakePane }));
vi.mock('./panes/DocxPane', () => ({ DocxPane: FakePane }));
vi.mock('./panes/PptxPane', () => ({ PptxPane: FakePane }));
vi.mock('./useBuiltinLock', () => ({ useBuiltinLock: () => ({ lock: { status: 'edit', lock: 'lock-1' }, lost: null }) }));
vi.mock('@/items/preview/useFileSource', () => ({ useFileSource: () => ({ status: 'ready', source: { url: '/blob/book', version: 'v1' } }) }));
vi.mock('./useOfficeSave', () => ({
  useOfficeSave: () => ({ state: { status: 'saved' }, takenBy: null, save: vi.fn(), saveCopy: vi.fn(), onChange: vi.fn(), leave: { asking: false, stay: vi.fn(), go: vi.fn() } }),
}));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));
vi.mock('@frameer/shell/stageTools', () => ({ useStageTools: () => undefined }));

const { BuiltinOfficeEditor } = await import('./BuiltinOfficeEditor');

const book = makeItem({ id: 'book', name: 'Budget.xlsx', type: 'file' });

async function openEditor(): Promise<PaneProps> {
  render(<BuiltinOfficeEditor item={book} />);
  await screen.findByLabelText('Name box');
  if (!pane.props) throw new Error('the pane did not mount');
  return pane.props;
}

describe('BuiltinOfficeEditor until its editor is ready', () => {
  beforeEach(() => {
    pane.props = null;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the pane hidden and busy, with Opening… over it, until the editor reports ready', async () => {
    const props = await openEditor();
    expect(screen.getByTestId('office-pane')).not.toBeVisible();
    expect(screen.getByTestId('office-pane')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Opening…');

    act(() => props.onReady({ save: async () => ({ bytes: new Uint8Array(), version: '1' }), entering: () => false }));
    expect(screen.getByTestId('office-pane')).toBeVisible();
    expect(screen.getByTestId('office-pane')).not.toHaveAttribute('aria-busy');
    expect(screen.queryByText('Opening…')).toBeNull();
  });

  it('shows the pane when the editor fails to open, so its own message is seen', async () => {
    const props = await openEditor();
    act(() => props.onError(new Error('The workbook could not be read')));
    expect(screen.getByTestId('office-pane')).toBeVisible();
    expect(screen.queryByText('Opening…')).toBeNull();
  });
});
