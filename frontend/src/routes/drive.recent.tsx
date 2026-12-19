/**
 * @file drive.recent.tsx
 * @description The `/drive/recent` route.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/recent')({ component: () => <DriveSectionView section="recent" /> });
