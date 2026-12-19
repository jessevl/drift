/**
 * @file settings.index.tsx
 * @description The `/settings` route: the first section on a wide screen, the list of sections on a phone.
 */
import { createFileRoute } from '@tanstack/react-router';
import { SettingsHomeView } from '@/app/views/SettingsRoute';

export const Route = createFileRoute('/settings/')({ component: SettingsHomeView });
