/**
 * @file usePWAInstall.test.ts
 * @description Tests for the install hook: captures the prompt, hides after install and after a dismissal, and remembers the dismissal.
 * Ported from planneer@a73f6b2:frontend/src/hooks/usePWAInstall.test.ts
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { SESSIONS_KEY, SESSION_COUNTED_KEY, usePWAInstall } from './usePWAInstall';

function mockDisplayMode(standalone: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: standalone && query.includes('standalone'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
}

function promptEvent(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  return Object.assign(event, { prompt: vi.fn().mockResolvedValue(undefined), userChoice: Promise.resolve({ outcome, platform: 'web' }) });
}

describe('usePWAInstall', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(SESSIONS_KEY, '2');
    sessionStorage.setItem(SESSION_COUNTED_KEY, '1');
    mockDisplayMode(false);
  });

  it('waits for the second session: the first visit shows no offer, the next one does', () => {
    localStorage.clear();
    sessionStorage.clear();
    expect(renderHook(() => usePWAInstall()).result.current.canInstall).toBe(false);
    // Same tab session: still the first.
    expect(renderHook(() => usePWAInstall()).result.current.canInstall).toBe(false);
    // A new browser session on the same device.
    sessionStorage.clear();
    expect(renderHook(() => usePWAInstall()).result.current.canInstall).toBe(true);
  });

  it('captures the install prompt and runs it once', async () => {
    const { result } = renderHook(() => usePWAInstall());
    expect(result.current.canInstall).toBe(true);
    expect(result.current.hasDeferredPrompt).toBe(false);

    const event = promptEvent('accepted');
    act(() => {
      window.dispatchEvent(event);
    });
    await waitFor(() => expect(result.current.hasDeferredPrompt).toBe(true));
    expect(event.defaultPrevented).toBe(true);

    let accepted = false;
    await act(async () => {
      accepted = await result.current.promptInstall();
    });
    expect(accepted).toBe(true);
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(result.current.hasDeferredPrompt).toBe(false);
  });

  it('does not offer installing an app that runs standalone', () => {
    mockDisplayMode(true);
    const { result } = renderHook(() => usePWAInstall());
    expect(result.current.isInstalled).toBe(true);
    expect(result.current.canInstall).toBe(false);
  });

  it('remembers a dismissal for a day', () => {
    const first = renderHook(() => usePWAInstall());
    act(() => first.result.current.dismissInstall());
    expect(first.result.current.canInstall).toBe(false);
    first.unmount();

    expect(renderHook(() => usePWAInstall()).result.current.canInstall).toBe(false);
    localStorage.setItem('drift-pwa-install-dismissed', new Date(Date.now() - 2 * 86_400_000).toISOString());
    expect(renderHook(() => usePWAInstall()).result.current.canInstall).toBe(true);
  });

  it('hides once the app is installed', async () => {
    const { result } = renderHook(() => usePWAInstall());
    act(() => {
      window.dispatchEvent(new Event('appinstalled'));
    });
    await waitFor(() => expect(result.current.isInstalled).toBe(true));
    expect(result.current.canInstall).toBe(false);
  });
});
