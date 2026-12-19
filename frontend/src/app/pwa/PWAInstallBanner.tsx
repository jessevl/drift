/**
 * @file PWAInstallBanner.tsx
 * @description A dismissible banner offering to install Drift. It shows only where installing works: when the browser handed over its install prompt (Chromium), or on iOS where the steps are Share, then Add to Home Screen, which it explains. Hidden once installed or dismissed.
 * Ported from planneer@a73f6b2:frontend/src/components/common/PWAInstallBanner.tsx
 *
 * There is no banner where nothing can be installed, and it sits above the phone tab bar.
 * Used by: the app shell.
 */
import { useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from '@/items/icons/lucide';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { usePWAInstall } from './usePWAInstall';

const button = 'inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

export function PWAInstallBanner() {
  const { canInstall, hasDeferredPrompt, isIOS, promptInstall, dismissInstall } = usePWAInstall();
  const isMobile = useIsMobile();
  const [showSteps, setShowSteps] = useState(false);

  if (!canInstall || !(hasDeferredPrompt || isIOS)) return null;

  return (
    <section
      aria-label="Install Drift"
      data-testid="pwa-banner"
      className={`fixed z-[150] rounded-[var(--radius-list)] border border-[var(--line-2)] bg-[var(--paper)] p-4 shadow-[var(--shadow-float)] ${
        isMobile ? 'inset-x-3.5 bottom-[176px]' : 'bottom-5 left-1/2 w-80 -translate-x-1/2'
      }`}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[var(--radius-glyph)] bg-[var(--coral-soft)] text-[var(--coral-ink)]" aria-hidden="true">
          {isMobile ? <Smartphone className="h-5 w-5" strokeWidth={1.7} /> : <Download className="h-5 w-5" strokeWidth={1.7} />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-[var(--ink)]">Install Drift</h2>
          <p className="mt-0.5 text-xs text-[var(--ink-2)]">Keep files for offline use, and share to Drift from other apps.</p>
          {showSteps ? (
            <ol className="mt-3 flex flex-col gap-2 text-xs text-[var(--ink-2)]">
              <li className="flex items-center gap-2">
                <Share className="h-4 w-4 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
                <span>Tap <strong className="text-[var(--ink)]">Share</strong> in the browser toolbar.</span>
              </li>
              <li className="flex items-center gap-2">
                <PlusSquare className="h-4 w-4 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
                <span>Choose <strong className="text-[var(--ink)]">Add to Home Screen</strong>.</span>
              </li>
            </ol>
          ) : null}
          <div className="mt-3 flex items-center gap-2">
            {showSteps ? (
              <button type="button" onClick={dismissInstall} className={`${button} bg-[var(--coral-strong)] text-white`}>
                Got it
              </button>
            ) : (
              <>
                <button type="button" onClick={() => (hasDeferredPrompt ? void promptInstall() : setShowSteps(true))} className={`${button} bg-[var(--coral-strong)] text-white`}>
                  {hasDeferredPrompt ? 'Install' : 'How to install'}
                </button>
                <button type="button" onClick={dismissInstall} className={`${button} text-[var(--ink-2)] hover:bg-[var(--hover)]`}>
                  Not now
                </button>
              </>
            )}
          </div>
        </div>
        <button type="button" onClick={dismissInstall} aria-label="Dismiss" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <X className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
