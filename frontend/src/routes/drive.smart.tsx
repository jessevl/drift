/**
 * @file drive.smart.tsx
 * @description The `/drive/smart` route: the overview of every smart folder.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/smart')({ component: () => <DriveSectionView section="smart" /> });
