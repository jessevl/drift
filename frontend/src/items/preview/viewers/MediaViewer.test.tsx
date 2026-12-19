/**
 * @file MediaViewer.test.tsx
 * @description The video viewer says "Can't play" with the browser's reason when the element fails, and tries again when the source URL changes (a renewed token), instead of keeping the error of the old URL.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { buildSource } from '../useFileSource';

vi.mock('./useClientPoster', () => ({ useClientPoster: () => undefined }));

const { MediaViewer } = await import('./MediaViewer');
const { mediaErrorReason } = await import('./mediaError');

const item = makeItem({ id: 'v1', type: 'file', name: 'clip.mp4', mime: 'video/mp4' });
const content = { sha: 'abc', mime: 'video/mp4', size: 10, name: 'clip.mp4', version: 'v', thumbs: {} };
const view = (token: string) => <MediaViewer item={item} source={buildSource(content, token, null)} mode="full" zoom={1} onZoomChange={() => undefined} />;

describe('MediaViewer', () => {
  it('shows the failure of a source, and plays a new source once the token is renewed', () => {
    const { rerender } = render(view('expired'));
    fireEvent.error(screen.getByTestId('viewer-media'));
    expect(screen.getByText(/Can’t play this format/)).toBeInTheDocument();

    rerender(view('fresh'));
    expect(screen.queryByText(/Can’t play this format/)).not.toBeInTheDocument();
    expect(screen.getByTestId('viewer-media').getAttribute('src')).toContain('t=fresh');
  });

  it('names what the browser said went wrong', () => {
    render(view('t'));
    const media = screen.getByTestId('viewer-media');
    Object.defineProperty(media, 'error', { value: { code: 3, message: 'PIPELINE_ERROR_DECODE: VDA error' } });
    fireEvent.error(media);
    expect(screen.getByTestId('viewer-media-reason').textContent).toBe('Decode error: PIPELINE_ERROR_DECODE: VDA error');
  });

  it('gives a short reason without a message, and none without an error', () => {
    expect(mediaErrorReason({ code: 4, message: '' } as MediaError)).toBe('Format not supported');
    expect(mediaErrorReason(null)).toBe('');
  });
});
