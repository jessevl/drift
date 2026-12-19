/**
 * @file PWAInstallBanner.test.tsx
 * @description Tests the install banner: nothing where installing is impossible, Install with the captured prompt, the Share steps on iOS, and the dismissal.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PWAInstallBanner } from './PWAInstallBanner';
import { SESSIONS_KEY, SESSION_COUNTED_KEY } from './usePWAInstall';

function mockMatchMedia() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
}

function captureablePrompt() {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  return Object.assign(event, { prompt: vi.fn().mockResolvedValue(undefined), userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }) });
}

/** A navigator with the given user agent and touch points (the real one has getters only). */
function stubNavigator(userAgent: string, maxTouchPoints: number) {
  vi.stubGlobal('navigator', Object.create(window.navigator, { userAgent: { value: userAgent }, maxTouchPoints: { value: maxTouchPoints }, platform: { value: 'Linux' } }));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(SESSIONS_KEY, '2');
  sessionStorage.setItem(SESSION_COUNTED_KEY, '1');
  mockMatchMedia();
  stubNavigator('Mozilla/5.0 (X11; Linux x86_64) Chrome/130', 0);
});

describe('PWAInstallBanner', () => {
  it('shows nothing where the browser cannot install the app', () => {
    render(<PWAInstallBanner />);
    expect(screen.queryByRole('region', { name: 'Install Drift' })).toBeNull();
  });

  it('offers Install once the browser hands over its prompt, and runs it', async () => {
    render(<PWAInstallBanner />);
    const event = captureablePrompt();
    act(() => {
      window.dispatchEvent(event);
    });
    const install = await screen.findByRole('button', { name: 'Install' });
    fireEvent.click(install);
    await waitFor(() => expect(event.prompt).toHaveBeenCalledTimes(1));
  });

  it('explains Share and Add to Home Screen on iOS', async () => {
    stubNavigator('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari', 5);
    render(<PWAInstallBanner />);
    fireEvent.click(await screen.findByRole('button', { name: 'How to install' }));
    expect(screen.getByText('Add to Home Screen')).toBeInTheDocument();
    expect(screen.getByText('Share')).toBeInTheDocument();
  });

  it('goes away when dismissed, and stays away', async () => {
    const { unmount } = render(<PWAInstallBanner />);
    act(() => {
      window.dispatchEvent(captureablePrompt());
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('region', { name: 'Install Drift' })).toBeNull();
    unmount();

    render(<PWAInstallBanner />);
    act(() => {
      window.dispatchEvent(captureablePrompt());
    });
    expect(screen.queryByRole('region', { name: 'Install Drift' })).toBeNull();
  });
});
