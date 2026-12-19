/**
 * @file UpdateBanner.tsx
 * @description Registers the service worker and, when a new version of the app is installed and waiting, offers "Update": the page reloads once the new worker takes over. Nothing reloads by itself, so an edit in progress is never interrupted.
 * Based on planneer@a73f6b2:frontend/src/hooks/usePWA.ts (the update flow)
 *
 * Used by: the app shell.
 */
import { usePWA } from './usePWA';

export function UpdateBanner() {
  const { needsUpdate, applyUpdate } = usePWA();
  if (!needsUpdate) return null;
  return (
    <div role="status" className="fixed inset-x-3.5 top-3.5 z-[160] flex items-center gap-3 rounded-full border border-[var(--line-2)] bg-[var(--paper)] py-1.5 pl-4 pr-1.5 shadow-[var(--shadow-float)] md:inset-x-auto md:left-1/2 md:-translate-x-1/2">
      <span className="flex-1 text-sm text-[var(--ink)]">A new version of Drift is ready.</span>
      <button type="button" onClick={() => void applyUpdate()} className="min-h-11 rounded-full bg-[var(--coral-strong)] px-4 text-sm font-medium text-white focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
        Update
      </button>
    </div>
  );
}
