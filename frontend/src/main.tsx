/**
 * @file main.tsx
 * @description Browser entry: fonts and styles, then the TanStack Router tree. The providers sit inside the root route (see routes/__root.tsx and app/AppProviders.tsx).
 * Ported from planneer@a73f6b2:frontend/src/main.tsx
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import './index.css';

const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root element');

createRoot(rootElement).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
