/**
 * @file drive.shared.tsx
 * @description The `/drive/shared` route: the links and file requests the person made.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/shared')({ component: () => <DriveSectionView section="shared" /> });
