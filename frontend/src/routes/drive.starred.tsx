/**
 * @file drive.starred.tsx
 * @description The `/drive/starred` route.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/starred')({ component: () => <DriveSectionView section="starred" /> });
