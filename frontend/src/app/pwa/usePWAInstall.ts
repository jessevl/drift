/**
 * @file usePWAInstall.ts
 * @description Hook to manage the PWA install prompt: captures `beforeinstallprompt`, knows whether the app already runs installed (standalone), and remembers a dismissal for a day, and waits for the device's second session.
 * Ported from planneer@a73f6b2:frontend/src/hooks/usePWAInstall.ts
 *
 * The install and dismissed flags are local state, the dismissal read
 * is guarded for blocked storage, and iOS standalone is read without `any`.
 * Used by: the install banner.
 */
import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface UsePWAInstallReturn {
  /** Not installed, not dismissed and not the device's first session: the banner may show. */
  canInstall: boolean;
  isInstalled: boolean;
  /** Triggers the browser's install prompt; resolves true when accepted. */
  promptInstall: () => Promise<boolean>;
  dismissInstall: () => void;
  isIOS: boolean;
  /** The browser fires `beforeinstallprompt` (Chromium); Safari needs the manual steps. */
  supportsInstallPrompt: boolean;
  /** The native prompt has been captured and can be shown. */
  hasDeferredPrompt: boolean;
}

const DISMISSED_KEY = 'drift-pwa-install-dismissed';
/** Browser sessions this device has seen (counted once per tab session); the banner waits for the second, so a first visit is not covered by an offer. */
export const SESSIONS_KEY = 'drift-sessions';
export const SESSION_COUNTED_KEY = 'drift-session-counted';

/** Counts this browser session once and says whether the device has been here before (a calm moment to offer installing). */
function readReturning(): boolean {
  try {
    let sessions = Number(localStorage.getItem(SESSIONS_KEY) ?? '0') || 0;
    if (!sessionStorage.getItem(SESSION_COUNTED_KEY)) {
      sessionStorage.setItem(SESSION_COUNTED_KEY, '1');
      sessions += 1;
      localStorage.setItem(SESSIONS_KEY, String(sessions));
    }
    return sessions >= 2;
  } catch {
    // Blocked storage: no way to tell a first visit; offer it.
    return true;
  }
}
const DISMISSED_EXPIRY_DAYS = 1;

function readDismissed(): boolean {
  try {
    const stored = localStorage.getItem(DISMISSED_KEY);
    if (!stored) return false;
    const days = (Date.now() - new Date(stored).getTime()) / 86_400_000;
    if (days < DISMISSED_EXPIRY_DAYS) return true;
    localStorage.removeItem(DISMISSED_KEY);
  } catch {
    // Storage is blocked: the banner may reappear, which is harmless.
  }
  return false;
}

function isStandalone(): boolean {
  const iosStandalone = 'standalone' in navigator && navigator.standalone === true;
  return window.matchMedia('(display-mode: standalone)').matches || iosStandalone;
}

export function usePWAInstall(): UsePWAInstallReturn {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(isStandalone);
  const [isDismissed, setIsDismissed] = useState(readDismissed);
  const [returning] = useState(readReturning);
  const [isIOS] = useState(() => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  const [supportsInstallPrompt] = useState(() => 'onbeforeinstallprompt' in window);

  useEffect(() => {
    const query = window.matchMedia('(display-mode: standalone)');
    const check = () => setIsInstalled(isStandalone());
    query.addEventListener('change', check);
    return () => query.removeEventListener('change', check);
  }, []);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault(); // no mini-infobar: the banner offers it
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    setDeferredPrompt(null); // a prompt can be used once
    return outcome === 'accepted';
  }, [deferredPrompt]);

  const dismissInstall = useCallback(() => {
    setIsDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, new Date().toISOString());
    } catch {
      // Blocked storage: dismissed for this visit only.
    }
  }, []);

  return {
    canInstall: !isInstalled && !isDismissed && returning,
    isInstalled,
    promptInstall,
    dismissInstall,
    isIOS,
    supportsInstallPrompt,
    hasDeferredPrompt: deferredPrompt !== null,
  };
}
