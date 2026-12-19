/**
 * @file drive.f.$folderId.tsx
 * @description The `/drive/f/$folderId` route: a folder in the drive.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveFolderRoute } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/f/$folderId')({ component: DriveFolderRoute });
