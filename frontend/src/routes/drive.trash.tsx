/**
 * @file drive.trash.tsx
 * @description The `/drive/trash` route.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/trash')({ component: () => <DriveSectionView section="trash" /> });
