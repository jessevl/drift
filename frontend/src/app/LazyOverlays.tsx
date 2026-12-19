/**
 * @file LazyOverlays.tsx
 * @description The shell's dialogs that are closed at first paint (smart folder gallery, task dialogs, section manager, the `?` shortcuts), each behind a store flag and a chunk of its own (`preloadable`). The create chooser is the exception: it is small and must open at once under the + (the 100 ms bar), so it is in the entry chunk. They all render nothing while closed, so keeping their code out of the first-load chunk costs nothing but one fetch, done at the first idle moment; once fetched a dialog renders in the frame it is asked for.
 *
 * Used by: the app shell.
 */
import { Suspense, useEffect, useState, type ReactElement } from 'react';
import { useSmartGalleryStore } from '@/stores/smartGalleryStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useUIStore } from '@/stores/uiStore';
import { CreateHost } from './shell/CreateHost';

/** The overlays take no props: each reads its own store. */
type Overlay = () => ReactElement | null;

/**
 * A dialog whose code is a chunk of its own, drawn in the frame it is asked for once the chunk is in. Not `React.lazy`: that
 * suspends on its first render even when the module was fetched long before, and React 19 holds a boundary's content back
 * for 300 ms after a fallback, which would delay the first phone "+" in Tasks. Asked for
 * before its chunk is in, it draws nothing, fetches it and draws as soon as it arrives (a plain update, not a Suspense retry).
 */
function preloadable(load: () => Promise<{ default: Overlay }>) {
  let ready: Overlay | null = null;
  let pending: Promise<void> | null = null;
  const keep = (): Promise<void> => {
    pending ??= load().then(
      (module) => {
        ready = module.default;
      },
      (error: unknown) => {
        // A failed fetch (offline, a new release) is tried again the next time the dialog is asked for.
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  function Preloaded() {
    const [, arrived] = useState(0);
    useEffect(() => {
      if (!ready) keep().then(() => arrived((n) => n + 1), () => undefined);
    }, []);
    const Ready = ready;
    return Ready ? <Ready /> : null;
  }
  return { Component: Preloaded, load: keep };
}

const gallery = preloadable(() => import('@/features/smart/SmartGallery').then((m) => ({ default: m.SmartGallery })));
const taskDialogs = preloadable(() => import('@/features/tasks/TaskDialogs').then((m) => ({ default: m.TaskDialogs })));
const sections = preloadable(() => import('@/features/tasks/sections/SectionManager').then((m) => ({ default: m.SectionManagerModal })));
const shortcuts = preloadable(() => import('@/features/settings/ShortcutsOverlay').then((m) => ({ default: m.ShortcutsOverlay })));
const loaders = [gallery.load, taskDialogs.load, sections.load, shortcuts.load];
const SmartGallery = gallery.Component;
const TaskDialogs = taskDialogs.Component;
const SectionManagerModal = sections.Component;
const ShortcutsOverlay = shortcuts.Component;

/**
 * The chunks are fetched at the first idle moment, so they stay out of the first load but are usually there when a dialog
 * opens. The command palette is not lazy: people press Ctrl+K and type at once, and keystrokes typed while a chunk loads
 * would be lost.
 */
function usePrefetchOnIdle() {
  useEffect(() => {
    const run = () => loaders.forEach((load) => void load().catch(() => undefined));
    // The first quiet moment after the app opened (at the latest 1.5 s): a "+" tapped a second after opening finds the sheet's code there.
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(run, { timeout: 1500 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(run, 1500);
    return () => window.clearTimeout(handle);
  }, []);
}

export function LazyOverlays() {
  usePrefetchOnIdle();
  const galleryOpen = useSmartGalleryStore((s) => s.open);
  const taskDialogOpen = useTaskUiStore((s) => s.create !== null || s.editModalId !== null);
  const sectionsOpen = useTaskUiStore((s) => s.sectionManagerList !== null);
  const shortcutsOpen = useUIStore((s) => s.shortcutsOpen);
  return (
    <Suspense fallback={null}>
      <CreateHost />
      {galleryOpen ? <SmartGallery /> : null}
      {taskDialogOpen ? <TaskDialogs /> : null}
      {sectionsOpen ? <SectionManagerModal /> : null}
      {shortcutsOpen ? <ShortcutsOverlay /> : null}
    </Suspense>
  );
}
