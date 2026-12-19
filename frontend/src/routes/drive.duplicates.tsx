/**
 * @file drive.duplicates.tsx
 * @description The `/drive/duplicates` route.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/duplicates')({ component: () => <DriveSectionView section="duplicates" /> });
