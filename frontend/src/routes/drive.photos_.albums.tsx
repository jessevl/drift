/**
 * @file drive.photos_.albums.tsx
 * @description The `/drive/photos/albums` route: the Albums tab of Photos.
 */
import { createFileRoute } from '@tanstack/react-router';
import { AlbumsPage } from '@/features/drive/photos/albums/AlbumsPage';

export const Route = createFileRoute('/drive/photos_/albums')({ component: AlbumsPage });
