/**
 * @file tasks.$filter.tsx
 * @description The `/tasks/$filter` route (inbox, today, upcoming, all). `?day=YYYY-MM-DD` is the day Upcoming is scrolled to.
 */
import { createFileRoute } from '@tanstack/react-router';
import { TasksFilterRoute } from '@/app/views/RouteViews';
import { parseTasksSearch } from '@/features/tasks/upcomingDay';

export const Route = createFileRoute('/tasks/$filter')({
  validateSearch: (raw: Record<string, unknown>) => parseTasksSearch(raw),
  component: TasksFilterRoute,
});
