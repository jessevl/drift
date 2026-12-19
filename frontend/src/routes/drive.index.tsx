/**
 * @file drive.index.tsx
 * @description The `/drive` route: the workspace root in the drive.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/')({ component: () => <DriveView /> });
