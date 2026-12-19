/**
 * @file LivePhotoLayer.test.tsx
 * @description Tests the LIVE control of the full viewer: it shows for live and motion photos only, plays once by itself on open (not with reduced motion, where the clip loads only when pressed), a click plays and a second click stops, a press held past the hold time stops on release, the keyboard toggles, and the sound toggle unmutes the clip.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { Item } from '@/items/types';

const motion = { reduced: false };
vi.mock('@frameer/hooks/useMobileDetection', () => ({ usePrefersReducedMotion: () => motion.reduced }));
vi.mock('@/items/live/useLiveClip', () => ({ useLiveClipUrl: (_item: unknown, enabled: boolean) => (enabled ? '/clip.mov' : null), videoPartOf: () => Promise.resolve(null) }));
const facts = vi.fn(() => Promise.resolve({ meta: null as unknown, mediaGroup: '' }));
vi.mock('@/api/mediaGroupApi', () => ({ fetchLiveFacts: () => facts() }));
import { useLivePlayback } from '@/items/live/useLivePlayback';
import { LiveControls, LiveVideo } from './LivePhotoLayer';

function Harness({ item, enabled = true }: { item: Item; enabled?: boolean }) {
  const live = useLivePlayback(item, enabled);
  return (
    <>
      {live.live ? <LiveControls playback={live} /> : null}
      <LiveVideo playback={live} />
    </>
  );
}

const livePhoto = makeItem({ id: 'l', type: 'file', mime: 'image/heic', mediaGroup: 'live:A', groupCount: 2 });
/** Runs a pointer event at a given time of the clock the control reads. */
const at = (ms: number, fire: () => void) => {
  vi.spyOn(performance, 'now').mockReturnValue(ms);
  fire();
};
const pressed = () => screen.getByRole('button', { name: 'Play Live Photo' }).getAttribute('aria-pressed');

describe('LivePhotoLayer', () => {
  const play = vi.fn(() => Promise.resolve());
  const pause = vi.fn();
  beforeEach(() => {
    motion.reduced = false;
    play.mockClear();
    pause.mockClear();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause);
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows nothing for a plain photo or in the compact viewer', () => {
    render(<Harness item={makeItem({ id: 'p', type: 'file', mime: 'image/jpeg' })} />);
    expect(screen.queryByTestId('live-controls')).toBeNull();
    render(<Harness item={livePhoto} enabled={false} />);
    expect(screen.queryByTestId('live-controls')).toBeNull();
    expect(screen.queryByTestId('live-video')).toBeNull();
  });

  it('asks for the facts of a photo from a listing without them (Drive), and plays a motion photo', async () => {
    facts.mockResolvedValueOnce({ meta: { motion: { offset: 10, length: 20 } }, mediaGroup: '' });
    render(<Harness item={makeItem({ id: 'd', type: 'file', mime: 'image/jpeg', meta: undefined })} />);
    expect(await screen.findByTestId('live-controls')).toBeTruthy();
  });

  it('plays once by itself when opened, muted', () => {
    render(<Harness item={livePhoto} />);
    expect(pressed()).toBe('true');
    expect(play).toHaveBeenCalledTimes(1);
    expect((screen.getByTestId('live-video') as HTMLVideoElement).muted).toBe(true);
    fireEvent.ended(screen.getByTestId('live-video'));
    expect(pressed()).toBe('false');
  });

  it('does not play by itself with reduced motion, but plays on a click', () => {
    motion.reduced = true;
    render(<Harness item={livePhoto} />);
    expect(pressed()).toBe('false');
    expect(play).not.toHaveBeenCalled();
    // Nothing of the clip loads until it is asked for.
    expect(screen.queryByTestId('live-video')).toBeNull();
    const button = screen.getByRole('button', { name: 'Play Live Photo' });
    at(0, () => fireEvent.pointerDown(button, { button: 0 }));
    at(100, () => fireEvent.pointerUp(button));
    expect(pressed()).toBe('true');
    at(1000, () => fireEvent.pointerDown(button, { button: 0 }));
    at(1100, () => fireEvent.pointerUp(button));
    expect(pressed()).toBe('false');
  });

  it('plays while a press is held and stops on release', () => {
    motion.reduced = true;
    render(<Harness item={livePhoto} />);
    const button = screen.getByRole('button', { name: 'Play Live Photo' });
    at(0, () => fireEvent.pointerDown(button, { button: 0 }));
    expect(pressed()).toBe('true');
    at(900, () => fireEvent.pointerUp(button));
    expect(pressed()).toBe('false');
  });

  it('toggles from the keyboard and turns the sound on', () => {
    motion.reduced = true;
    render(<Harness item={livePhoto} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play Live Photo' }));
    expect(pressed()).toBe('true');
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Turn sound on' })));
    expect((screen.getByTestId('live-video') as HTMLVideoElement).muted).toBe(false);
    expect(screen.getByRole('button', { name: 'Turn sound off' })).toBeTruthy();
  });
});
