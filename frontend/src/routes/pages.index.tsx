/**
 * @file pages.tsx
 * @description The `/pages` route: the Pages landing.
 */
import { createFileRoute } from '@tanstack/react-router';
import { PagesView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/pages/')({ component: PagesView });
