/**
 * @file drive.photos.tsx
 * @description The `/drive/photos` route. Its query string (`filter`, `zoom`) is validated here, so the filter is part of the link.
 */
import { createFileRoute } from '@tanstack/react-router';
import { DriveSectionView } from '@/app/views/RouteViews';
import { parsePhotosSearch } from '@/lib/photosZoom';

export const Route = createFileRoute('/drive/photos')({
  validateSearch: (raw: Record<string, unknown>) => parsePhotosSearch(raw),
  component: () => <DriveSectionView section="photos" />,
});
