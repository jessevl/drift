/**
 * @file pages.today.tsx
 * @description The `/pages/today` route: opens today's journal page.
 */
import { createFileRoute } from '@tanstack/react-router';
import { JournalView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/pages/today')({ component: JournalView });
