/**
 * @file __root.tsx
 * @description Root route: the layout lives in app/RootLayout.tsx.
 */
import { createRootRoute } from '@tanstack/react-router';
import { RootLayout } from '@/app/RootLayout';
import { NotFoundView } from '@/app/views/NotFoundView';

export const Route = createRootRoute({ component: RootLayout, notFoundComponent: NotFoundView });
