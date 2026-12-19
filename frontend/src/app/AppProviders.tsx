/**
 * @file AppProviders.tsx
 * @description What every screen needs around it: the error boundary, theme and config initializers, the confirm dialog host and the toast host.
 * Based on planneer@a73f6b2:frontend/src/main.tsx and routes/__root.tsx (the provider parts)
 *
 * Used by: the root route.
 */
import type { ReactNode } from 'react';
import { ChromeIconsProvider, ConfirmModal, ErrorBoundary, ToastContainer } from '@frameer/components';
import { EmptyPictures } from '@frameer/components/ui/EmptyState';
import { EMPTY_SCENE } from '@/items/pictures/emptyScenes';
import { EmptyPicture, MomentPicture } from '@/items/pictures/LazyPictures';
import { ConfigInitializer } from './ConfigInitializer';
import { ThemeInitializer } from './ThemeInitializer';

// Frameer's own chrome (chevrons, toasts, banners, empty states, common/Icons) draws the Drift line set by default, the same drawings as the app's toolbars. The style is the house style of the icons drawn by a runtime name (an item's custom icon, the icon picker grid), the only ones still drawn from Lucide.
const CHROME_STYLE = { className: 'gi-line gi-inherit', strokeWidth: 1.7 };

// The empty states' clay pictures; a kind without one keeps Frameer's line picture.
const emptyPicture = (kind: string) => {
  const scene = EMPTY_SCENE[kind];
  return scene ? <EmptyPicture scene={scene} /> : null;
};

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ChromeIconsProvider style={CHROME_STYLE}>
    <ErrorBoundary context="App" picture={<MomentPicture moment="cup" className="mx-auto mb-5 h-24 w-36" />}>
      <ConfigInitializer />
      <ThemeInitializer />
      {/* The empty states draw Drift's clay pictures. */}
      <EmptyPictures picture={emptyPicture}>{children}</EmptyPictures>
      <ConfirmModal />
      <ToastContainer />
    </ErrorBoundary>
    </ChromeIconsProvider>
  );
}
