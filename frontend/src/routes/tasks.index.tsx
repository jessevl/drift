/**
 * @file tasks.index.tsx
 * @description The `/tasks` route.
 */
import { createFileRoute } from '@tanstack/react-router';
import { TasksView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/tasks/')({ component: () => <TasksView /> });
