/**
 * @file drive.linked.$name.tsx
 * @description The `/drive/linked/$name` route: a linked folder (a folder of the server's disk, read-only). `?path=` is the directory inside it, so every directory is a link.
 */
import { createFileRoute } from '@tanstack/react-router';
import { LinkedFolderRoute } from '@/app/views/RouteViews';

export const Route = createFileRoute('/drive/linked/$name')({
  validateSearch: (raw: Record<string, unknown>): { path: string } => ({ path: typeof raw.path === 'string' ? raw.path : '' }),
  component: LinkedFolderRoute,
});
