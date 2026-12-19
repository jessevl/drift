/**
 * @file main.tsx
 * @description Entry of the public bundle (share.html): styles, then the share app. It imports neither the router, the sync engine, the stores of the app shell nor the editor, so a visitor downloads a small page; the build fails if that stops being true (vite.config.ts, publicBundleGuard).
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './share.css';
import { ShareApp } from './ShareApp';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root element');

createRoot(rootElement).render(
  <StrictMode>
    <ShareApp />
  </StrictMode>,
);
