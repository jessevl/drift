/**
 * @file drive.activity.tsx
 * @description The `/drive/activity` route.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/activity')({ component: () => <DriveSectionView section="activity" /> });
