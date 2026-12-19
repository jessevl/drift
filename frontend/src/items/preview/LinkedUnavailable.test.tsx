/**
 * @file LinkedUnavailable.test.tsx
 * @description Tests the viewer choice for linked files: archives, comic books and presentations get the "not available in linked folders" state with a Download link, while an image still gets the image viewer and a real archive item still gets its viewer.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { linkedFileItem } from '@/items/linked/linkedItem';
import { makeItem } from '@/test-utils/items';
import { FileViewer } from './FileViewer';
import { useFileSource } from './useFileSource';

vi.mock('./viewers/ImageViewer', () => ({ ImageViewer: () => <div data-testid="image-viewer" /> }));
vi.mock('./viewers/ArchiveViewer', () => ({ ArchiveViewer: () => <div data-testid="archive-viewer" /> }));
vi.mock('./useFileSource', async (importOriginal) => ({ ...(await importOriginal<typeof import('./useFileSource')>()), useFileSource: vi.fn() }));

const linked = (name: string, mime: string) => linkedFileItem({ workspace: 'w1', name: 'media' }, { name, path: name, type: 'file', size: 9, modified: '2026-11-01T10:00:00Z', mime });
const ready = { status: 'ready', source: { url: '/u', downloadUrl: '/api/linked/w1/media/file?path=x&t=tok&download=1', name: 'x', sha: 's', token: 'tok', variantUrl: () => '/v' } };

beforeEach(() => {
  vi.mocked(useFileSource).mockReturnValue(ready as unknown as ReturnType<typeof useFileSource>);
});

describe('FileViewer for linked files', () => {
  it.each([
    ['a.zip', 'application/zip', 'archives'],
    ['b.cbz', 'application/vnd.comicbook+zip', 'comic books'],
    ['c.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'presentations'],
  ])('shows the unavailable state with Download for %s', (name, mime, what) => {
    render(<FileViewer item={linked(name, mime)} mode="full" />);
    expect(screen.getByTestId('linked-unavailable')).toHaveTextContent(`Previews of ${what} are not available in linked folders yet.`);
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', ready.source.downloadUrl);
    expect(screen.queryByTestId('archive-viewer')).toBeNull();
  });

  it('still opens a linked image in the image viewer', async () => {
    render(<FileViewer item={linked('p.jpg', 'image/jpeg')} mode="full" />);
    expect(await screen.findByTestId('image-viewer')).toBeInTheDocument();
    expect(screen.queryByTestId('linked-unavailable')).toBeNull();
  });

  it('leaves a real archive item to the archive viewer', async () => {
    render(<FileViewer item={makeItem({ id: 'real1', type: 'file', name: 'a.zip', mime: 'application/zip' })} mode="full" />);
    expect(await screen.findByTestId('archive-viewer')).toBeInTheDocument();
  });
});
