/**
 * @file bases.tsx
 * @description The `/bases` route: the Bases landing (every base as a card, and templates to start from).
 */
import { createFileRoute } from '@tanstack/react-router';
import { BasesView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/bases')({ component: BasesView });
