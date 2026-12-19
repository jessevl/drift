/**
 * @file index.tsx
 * @description The `/` route: Home (a placeholder until the Home step).
 */
import { createFileRoute } from '@tanstack/react-router';
import { HomeView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/')({ component: HomeView });
