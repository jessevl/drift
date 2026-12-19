/**
 * @file MarkdownImportSettings.test.tsx
 * @description Tests the Markdown import section: it summarises what picked files will create, imports into the Pages folder, and reports failures.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/items/types';

vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<object>()), toastError: vi.fn(), toastSuccess: vi.fn() }));

const { MarkdownImportSettings } = await import('./MarkdownImportSettings');
const { useItemsStore } = await import('@/stores/itemsStore');

const createItem = vi.fn();
const addSubpage = vi.fn();
const updateItem = vi.fn();

/** A File whose text() works under jsdom. */
function markdownFile(name: string, text: string, relativePath = ''): File {
  const file = new File([text], name, { type: 'text/markdown' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
  if (relativePath) Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

beforeEach(() => {
  vi.clearAllMocks();
  createItem.mockImplementation(async (input: { name: string }) => ({ id: `id-${input.name}`, parent: 'pages' }) as Item);
  useItemsStore.setState({
    byId: { pages: { id: 'pages', system: 'pages', deleted: '', type: 'folder' } as Item },
    createItem,
    addSubpage,
    updateItem,
  });
});

describe('MarkdownImportSettings', () => {
  it('summarises the picked files and imports them into the Pages folder', async () => {
    render(<MarkdownImportSettings />);
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Choose Markdown files'), { target: { files: [markdownFile('one.md', '# one\n\nhello'), markdownFile('two.md', 'second')] } });
    expect(await screen.findByText('2 pages will be created.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(screen.getByText('Created 2 items.')).toBeInTheDocument());
    expect(createItem).toHaveBeenCalledTimes(2);
    expect(createItem.mock.calls[0]?.[0]).toMatchObject({ type: 'page', name: 'one', parent: 'pages' });
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
  });

  it('keeps the folders of a picked folder', async () => {
    render(<MarkdownImportSettings />);
    fireEvent.change(screen.getByLabelText('Choose a folder'), {
      target: { files: [markdownFile('a.md', 'a', 'Docs/a.md'), markdownFile('logo.png', 'png', 'Docs/logo.png')] },
    });
    expect(await screen.findByText('1 page and 1 folder will be created.')).toBeInTheDocument();
    expect(screen.getByText('1 file is not Markdown and will be left out.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(createItem).toHaveBeenCalledWith(expect.objectContaining({ type: 'folder', name: 'Docs', parent: 'pages' })));
  });

  it('lists what could not be imported', async () => {
    createItem.mockRejectedValue(new Error('name is not allowed'));
    render(<MarkdownImportSettings />);
    fireEvent.change(screen.getByLabelText('Choose Markdown files'), { target: { files: [markdownFile('bad.md', 'x')] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }));
    expect(await screen.findByText('bad: name is not allowed')).toBeInTheDocument();
  });

  it('says so when no file is Markdown', async () => {
    render(<MarkdownImportSettings />);
    fireEvent.change(screen.getByLabelText('Choose Markdown files'), { target: { files: [markdownFile('x.png', 'x')] } });
    expect(await screen.findByText('No Markdown files found.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
  });
});
