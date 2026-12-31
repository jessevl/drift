/**
 * @file DriveSwitch.test.tsx
 * @description Tests the phone's Files | Photos switch: where it is the bar's title, which side is marked, and where each side leads.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));

const { DriveSwitch } = await import('./DriveSwitch');
const { showsDriveSwitch } = await import('./driveSwitchPaths');

const side = (name: string) => screen.getByRole('button', { name });

describe('DriveSwitch', () => {
  beforeEach(() => push.mockReset());

  it('is the title at the top level only', () => {
    for (const path of ['/', '/drive', '/drive/', '/drive/photos']) expect(showsDriveSwitch(path)).toBe(true);
    for (const path of ['/i/abc', '/pages', '/drive/f/abc', '/drive/recent', '/drive/photos/albums', '/drive/photos/map', '/drive/photos/memories', '/settings']) expect(showsDriveSwitch(path)).toBe(false);
  });

  it('marks the side you are in, and neither on Home', () => {
    const { rerender } = render(<DriveSwitch pathname="/drive" />);
    expect(side('Files')).toHaveAttribute('aria-pressed', 'true');
    expect(side('Photos')).toHaveAttribute('aria-pressed', 'false');
    rerender(<DriveSwitch pathname="/drive/photos" />);
    expect(side('Files')).toHaveAttribute('aria-pressed', 'false');
    expect(side('Photos')).toHaveAttribute('aria-pressed', 'true');
    rerender(<DriveSwitch pathname="/" />);
    expect(side('Files')).toHaveAttribute('aria-pressed', 'false');
    expect(side('Photos')).toHaveAttribute('aria-pressed', 'false');
  });

  it('leads to the other side, and nowhere from the side you are in', () => {
    const { rerender } = render(<DriveSwitch pathname="/drive" />);
    fireEvent.click(side('Files'));
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(side('Photos'));
    expect(push).toHaveBeenLastCalledWith('/drive/photos');
    rerender(<DriveSwitch pathname="/drive/photos" />);
    fireEvent.click(side('Files'));
    expect(push).toHaveBeenLastCalledWith('/drive');
  });
});
