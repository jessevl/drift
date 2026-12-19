/**
 * @file tasks.logbook.tsx
 * @description The `/tasks/logbook` route: the completed tasks by day.
 */
import { createFileRoute } from '@tanstack/react-router';
import { Logbook } from '@/features/tasks/Logbook';

export const Route = createFileRoute('/tasks/logbook')({ component: Logbook });
