/**
 * @file usePWA.ts
 * @description PWA service worker management hook: registers the worker once, follows its lifecycle (installed, waiting, controlling) and offers "update now".
 * Ported from planneer@a73f6b2:frontend/src/hooks/usePWA.ts
 *
 * Uses workbox-window. The worker is registered in development too (vite-plugin-pwa serves it
 * there, which the e2e tests rely on), and an update reloads the page once, when
 * the new worker takes control.
 * Used by: the app shell (registration), the update prompt.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { Workbox, messageSW } from 'workbox-window';

export interface PWAState {
  /** A worker is controlling this page, so the shell loads without the network. */
  isOfflineReady: boolean;
  /** A new version is installed and waiting. */
  needsUpdate: boolean;
  /** Why registration failed, or null. */
  error: string | null;
}

export interface UsePWAReturn extends PWAState {
  /** Activates the waiting version; the page reloads when it takes over. */
  applyUpdate: () => Promise<void>;
}

let state: PWAState = { isOfflineReady: false, needsUpdate: false, error: null };
const listeners = new Set<() => void>();
let workbox: Workbox | null = null;

function update(partial: Partial<PWAState>): void {
  state = { ...state, ...partial };
  for (const listener of listeners) listener();
}

/** The worker's address: vite-plugin-pwa serves a module worker in development and `sw.js` in the build. */
function workerUrl(): { url: string; type: 'module' | 'classic' } {
  return import.meta.env.DEV ? { url: '/dev-sw.js?dev-sw', type: 'module' } : { url: '/sw.js', type: 'classic' };
}

function register(): void {
  if (workbox || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const { url, type } = workerUrl();
  const wb = new Workbox(url, { type });
  workbox = wb;
  if (navigator.serviceWorker.controller) update({ isOfflineReady: true });

  wb.addEventListener('waiting', () => update({ needsUpdate: true }));
  wb.addEventListener('controlling', (event) => {
    // The first worker claims the page (offline ready); an updated one means the page runs old code, so reload.
    if (event.isUpdate) window.location.reload();
    else update({ isOfflineReady: true });
  });
  wb.register().catch((error: unknown) => update({ error: error instanceof Error ? error.message : 'Registration failed' }));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function applyUpdate(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration();
  if (registration?.waiting) await messageSW(registration.waiting, { type: 'SKIP_WAITING' });
}

export function usePWA(): UsePWAReturn {
  useEffect(register, []);
  const current = useSyncExternalStore(subscribe, () => state);
  return { ...current, applyUpdate };
}
