/**
 * @file DriveSwitch.test.tsx
 * @description Tests the phone's Files | Photos switch: where it shows, which side is on, and where each side leads (Files back to the last Drive place, Photos to the timeline).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));

const { DriveSwitch } = await import('./DriveSwitch');
const { showsDriveSwitch } = await import('./driveSwitchPaths');

describe('DriveSwitch', () => {
  beforeEach(() => push.mockReset());

  it('shows on Drive places and the three Photos pages, not on deeper pages', () => {
    for (const path of ['/', '/drive/f/abc', '/drive/recent', '/drive/photos', '/drive/photos/albums', '/drive/photos/map']) expect(showsDriveSwitch(path)).toBe(true);
    for (const path of ['/i/abc', '/pages', '/drive/photos/memories', '/drive/photos/duplicates', '/settings']) expect(showsDriveSwitch(path)).toBe(false);
  });

  it('marks the side you are in', () => {
    const { rerender } = render(<DriveSwitch pathname="/drive/f/abc" />);
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Photos' })).toHaveAttribute('aria-pressed', 'false');
    rerender(<DriveSwitch pathname="/drive/photos/map" />);
    expect(screen.getByRole('button', { name: 'Photos' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('goes to Photos, and back to the last Drive folder', () => {
    const { rerender } = render(<DriveSwitch pathname="/drive/f/abc" />);
    fireEvent.click(screen.getByRole('button', { name: 'Photos' }));
    expect(push).toHaveBeenLastCalledWith('/drive/photos');
    rerender(<DriveSwitch pathname="/drive/photos/albums" />);
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(push).toHaveBeenLastCalledWith('/drive/f/abc');
  });

  it('renders nothing elsewhere', () => {
    const { container } = render(<DriveSwitch pathname="/pages" />);
    expect(container).toBeEmptyDOMElement();
  });
});
