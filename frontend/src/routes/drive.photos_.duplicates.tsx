/**
 * @file drive.photos_.duplicates.tsx
 * @description The `/drive/photos/duplicates` route: the duplicate finder inside Photos (Identical, Same photo and Similar tabs).
 */
import { createFileRoute } from '@tanstack/react-router';
import { DuplicatesView } from '@/features/drive/duplicates/DuplicatesView';

export const Route = createFileRoute('/drive/photos_/duplicates')({ component: DuplicatesView });
